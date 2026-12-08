/**
 * Zarządzanie Biblioteką – panel katalogów i tagów w oknach wp.media i w Bibliotece mediów.
 *
 * Integracja przez natywne widoki/propsy wp.media:
 *  - filtr = propsy kolekcji `bmgp_folder` / `bmgp_tag` (WP sam wysyła je do query-attachments),
 *  - sortowanie = natywne `orderby`/`order` (+ `filesizeInBytes` dla wagi),
 *  - upload do aktywnego folderu = parametr pluploada w BeforeUpload.
 * Gest jest jeden: przeciągnij pliki na folder → przeniesienie (z Alt/⌥ → dodanie, plik zostaje też tam, gdzie był),
 * na tag → dopięcie tagu. Plik może leżeć w kilku katalogach naraz (model: `bmgpFolders`).
 * To samo bez przeciągania: pasek zaznaczenia → „Przenieś do…” / „Dodaj tag…” (mały wybierak z wyszukiwaniem).
 * Kampanie = tagi z flagą `campaign`, pokazywane pod folderem „Promocje” (przewijane okienko, od 9 pozycji z wyszukiwarką).
 * Prawy klik na pliku = małe menu z tymi samymi akcjami (Shift + prawy klik = menu przeglądarki).
 * Prototypy patchujemy od razu (nie w jQuery ready), bo media-grid tworzy ramkę na DOM ready.
 */
( function ( $, _, wp, data ) {
	'use strict';

	if ( ! wp || ! wp.media || ! wp.media.view || ! data ) {
		return;
	}

	var media = wp.media;
	var Query = media.model.Query;

	var store = {
		state: data.state, // { folders:[{id,name,parent,count,icon,core}], multi:[[id,id…]], tags:[{id,name,count,campaign}], total, none, productsRoot, promoRoot }
		uploadFolder: '', // '' | 'none' | id – folder wybrany ostatnio w dowolnym panelu
		trees: [],
		open: loadOpen(),
	};

	/* ------------------------------------------------------------------ */
	/* Pomocnicze                                                          */
	/* ------------------------------------------------------------------ */

	function loadOpen() {
		try {
			return JSON.parse( window.localStorage.getItem( 'bmgp-open' ) ) || {};
		} catch ( e ) {
			return {};
		}
	}

	function saveOpen() {
		try {
			window.localStorage.setItem( 'bmgp-open', JSON.stringify( store.open ) );
		} catch ( e ) {}
	}

	function folderById( id ) {
		return _.findWhere( store.state.folders, { id: Number( id ) } );
	}

	function tagById( id ) {
		return _.findWhere( store.state.tags, { id: Number( id ) } );
	}

	function childrenOf( id ) {
		return _.where( store.state.folders, { parent: id } );
	}

	/** Kampanie (najnowsze pierwsze – tak przychodzą z serwera) i zwykłe tagi. */
	function campaigns() {
		return _.where( store.state.tags, { campaign: true } );
	}

	function plainTags() {
		return _.reject( store.state.tags, function ( t ) {
			return t.campaign;
		} );
	}

	function rawCount( id ) {
		var f = folderById( id );
		return ( f ? f.count : 0 ) + _.reduce( childrenOf( id ), function ( sum, c ) {
			return sum + rawCount( c.id );
		}, 0 );
	}

	/**
	 * Liczba plików w folderze razem z podfolderami. Plik leżący w kilku z nich liczymy raz
	 * (`multi` = zestawy katalogów plików, które są w więcej niż jednym).
	 */
	function deepCount( id ) {
		return rawCount( id ) - _.reduce( store.state.multi || [], function ( sum, set ) {
			var n = _.filter( set, function ( f ) {
				return within( f, id );
			} ).length;
			return sum + Math.max( n - 1, 0 );
		}, 0 );
	}

	/** Katalogi pliku (od 2.10.0 może ich być kilka). */
	function foldersOf( m ) {
		var list = m.get( 'bmgpFolders' );
		if ( _.isArray( list ) ) {
			return list;
		}
		var f = m.get( 'bmgpFolder' );
		return f ? [ f ] : [];
	}

	/** Zapis katalogów w modelu (lista + pierwszy, dla zgodności). */
	function setFolders( m, list ) {
		m.set( { bmgpFolders: list, bmgpFolder: list.length ? list[ 0 ] : 0 }, { bmgp: true } );
	}

	/** Czy folder `id` leży w `ancestor` (lub nim jest). */
	function within( id, ancestor ) {
		var f = folderById( id );
		while ( f ) {
			if ( f.id === ancestor ) {
				return true;
			}
			f = folderById( f.parent );
		}
		return false;
	}

	function pathOf( id ) {
		var names = [];
		var f = folderById( id );
		while ( f ) {
			names.unshift( f.name );
			f = folderById( f.parent );
		}
		return names.join( ' › ' );
	}

	function plural( n, one, few, many ) {
		if ( 1 === n ) {
			return one;
		}
		var d = n % 10;
		var h = n % 100;
		return d >= 2 && d <= 4 && ( h < 12 || h > 14 ) ? few : many;
	}

	function el( tag, attrs, children ) {
		var node = document.createElement( tag );
		_.each( attrs || {}, function ( value, key ) {
			if ( 'text' === key ) {
				node.textContent = value;
			} else if ( 'className' === key ) {
				node.className = value;
			} else if ( null !== value && undefined !== value && false !== value ) {
				node.setAttribute( key, value );
			}
		} );
		_.each( children || [], function ( child ) {
			if ( child ) {
				node.appendChild( child );
			}
		} );
		return node;
	}

	/** Schowek: Clipboard API (https), a jak go nie ma – stara ścieżka przez textarea. */
	function copyText( text ) {
		if ( window.navigator.clipboard && window.isSecureContext ) {
			return window.navigator.clipboard.writeText( text );
		}
		var d = $.Deferred();
		var ta = el( 'textarea', { style: 'position:fixed;opacity:0;top:0;left:0' } );
		ta.value = text;
		document.body.appendChild( ta );
		ta.select();
		try {
			if ( document.execCommand( 'copy' ) ) {
				d.resolve();
			} else {
				d.reject();
			}
		} catch ( err ) {
			d.reject();
		}
		ta.remove();
		return d.promise();
	}

	function iconButton( action, icon, label ) {
		return el( 'button', {
			type: 'button',
			className: 'bmgp-act dashicons dashicons-' + icon,
			'data-act': action,
			title: label,
			'aria-label': label,
		} );
	}

	/* ------------------------------------------------------------------ */
	/* Serwer                                                              */
	/* ------------------------------------------------------------------ */

	function request( action, params ) {
		return $.post( data.ajaxUrl, _.extend( { action: 'bmgp_' + action, nonce: data.nonce }, params ) ).then(
			function ( res ) {
				if ( ! res || ! res.success ) {
					return $.Deferred().reject( res ).promise();
				}
				if ( res.data && res.data.state ) {
					setState( res.data.state );
				}
				return res.data;
			},
			function ( xhr ) {
				return $.Deferred().reject( xhr.responseJSON ).promise();
			}
		);
	}

	function fail( res ) {
		window.alert( ( res && res.data && res.data.message ) || 'Wystąpił błąd. Odśwież stronę i spróbuj ponownie.' );
	}

	function setState( state ) {
		store.state = state;
		syncDatalist();
		_.invoke( store.trees, 'render' );
	}

	var refreshState = _.debounce( function () {
		request( 'state' );
	}, 300 );

	/** Podpowiedzi istniejących tagów dla wszystkich pól tagów (panel + szczegóły pliku). */
	function syncDatalist() {
		var list = document.getElementById( 'bmgp-tag-list' );
		if ( ! list ) {
			list = el( 'datalist', { id: 'bmgp-tag-list' } );
			document.body.appendChild( list );
		}
		list.textContent = '';
		_.each( store.state.tags, function ( t ) {
			list.appendChild( el( 'option', { value: t.name } ) );
		} );
	}
	$( syncDatalist );

	/* ------------------------------------------------------------------ */
	/* Sortowanie po wadze: pole modelu z wp_prepare_attachment_for_js     */
	/* ------------------------------------------------------------------ */

	if ( Query && Query.orderby && ! _.contains( Query.orderby.allowed, 'filesizeInBytes' ) ) {
		Query.orderby.allowed.push( 'filesizeInBytes' );
	}

	var SORTS = [
		[ 'date:DESC', 'Najnowsze' ],
		[ 'date:ASC', 'Najstarsze' ],
		[ 'title:ASC', 'Nazwa A–Z' ],
		[ 'title:DESC', 'Nazwa Z–A' ],
		[ 'filesizeInBytes:DESC', 'Największe pliki' ],
		[ 'filesizeInBytes:ASC', 'Najmniejsze pliki' ],
	];

	/* ------------------------------------------------------------------ */
	/* Upload: aktywny folder doklejany do każdego pliku                   */
	/* ------------------------------------------------------------------ */

	if ( wp.Uploader ) {
		var uploaderInit = wp.Uploader.prototype.init;
		wp.Uploader.prototype.init = function () {
			uploaderInit.apply( this, arguments );
			this.uploader.bind( 'BeforeUpload', function ( up ) {
				var params = up.settings.multipart_params;
				var folder = Number( store.uploadFolder ) || 0;
				if ( folder ) {
					params.bmgp_folder = folder;
				} else {
					delete params.bmgp_folder;
				}
			} );
		};

		// Po zakończeniu kolejki: liczniki + odświeżenie przefiltrowanych widoków
		// (WP nie dokleja nowych plików do zapytań z niestandardowymi propsami).
		wp.Uploader.queue.on( 'reset', function () {
			refreshState();
			_.each( store.trees, function ( tree ) {
				if ( tree.isFiltered() ) {
					tree.browser.collection._requery();
				}
			} );
		} );
	}

	// Zmiany folderu/tagów z pola w szczegółach pliku → odśwież liczniki.
	// Pierwsze wczytanie modelu z serwera (undefined → wartość) to nie zmiana – pomijamy.
	// Zmiany z panelu niosą { bmgp: true } – liczniki przyszły już w odpowiedzi.
	media.model.Attachments.all.on( 'change:bmgpFolders change:bmgpTags', function ( model, value, options ) {
		var prev = model.previousAttributes();
		if ( ( options && options.bmgp ) || ! ( 'bmgpFolders' in prev || 'bmgpTags' in prev ) ) {
			return;
		}
		refreshState();
	} );

	/* ------------------------------------------------------------------ */
	/* Panel                                                               */
	/* ------------------------------------------------------------------ */

	var Tree = media.View.extend( {
		className: 'bmgp-tree',

		events: {
			'click .bmgp-item': 'onSelect',
			'keydown .bmgp-item': 'onItemKey',
			'click .bmgp-toggle': 'onToggle',
			'click .bmgp-act': 'onAction',
			'click .bmgp-new-folder': 'onNewFolder',
			'click .bmgp-new-tag': 'onNewTag',
			'click .bmgp-untag': 'onUntagSelection',
			'click .bmgp-find': 'onFind',
			'input .bmgp-find-input:not(.bmgp-promo-input)': 'onFindInput',
			'input .bmgp-promo-input': 'onPromoInput',
			'keydown .bmgp-find-input:not(.bmgp-promo-input)': 'onFindKey',
			'keydown .bmgp-promo-input': 'onPromoKey',
			'click .bmgp-bulk': 'onBulk',
			'click .bmgp-quick': 'onQuick',
			'click .bmgp-clear': 'onClearFilters',
			'click .bmgp-pill-x': 'onPillRemove',
			'input .bmgp-tag-filter': 'renderTags',
			'change .bmgp-sort': 'onSort',
		},

		initialize: function ( options ) {
			this.browser = options.browser;
			this.selection = this.browser.options.selection;
			// Ramki wp.media są wielokrotnego użytku – przejmij filtr, który kolekcja już ma.
			var props = this.browser.collection.props;
			this.active = props.has( 'bmgp_folder' ) ? props.get( 'bmgp_folder' ) : ''; // '' | 'none' | id
			this.activeTag = props.get( 'bmgp_tag' ) || 0;
			store.uploadFolder = this.active;
			store.trees.push( this );

			// Filtr panelu w natywnym walidatorze kolekcji: gdy plik przestanie pasować
			// (przeniesiony, zdjęty tag), WP sam usunie go z widoku i nie doda z powrotem.
			this.browser.collection.filters.bmgp = _.bind( this.matches, this );

			this.buildStatic();

			// Wąskie ekrany (panel schowany): jeden natywny select w pasku filtrów WP – katalog / promocja / tag.
			// Na szerokich CSS go ukrywa. Dodany jako widok paska, więc przeżywa jego przerysowania.
			if ( this.browser.toolbar ) {
				this.mobileSelect = el( 'select', { className: 'bmgp-mobile-filter attachment-filters', 'aria-label': 'Katalog, promocja lub tag' } );
				this.mobileSelect.addEventListener( 'change', _.bind( this.onMobileFilter, this ) );
				// Priorytet -72: za filtrem dat (-75), przed „Zaznaczanie wielu” (-70).
				this.browser.toolbar.set( 'bmgpMobile', new media.View( { el: this.mobileSelect, priority: -72 } ) );
			}
			this.render();

			// Draggable dopiero, gdy kursor najedzie na kafelek (zero kosztu dla nieużywanych).
			this.browser.$el.on( 'mouseenter.bmgp', '.attachment:not(.ui-draggable)', _.bind( this.makeDraggable, this ) );
			if ( this.selection ) {
				this.listenTo( this.selection, 'add remove reset', this.renderSelection );
			}
			// Biblioteka (siatka): tryb „Zaznaczanie wielu” – akcje już od jednego pliku.
			// Nie listenTo: ramka wp.media przekazuje on/off do kolekcji stanów, a Backbone 1.6 przy
			// sprzątaniu listenTo szuka wtedy _listeners na samej ramce i rzuca błąd – remove() się wywracał
			// i np. zakładka „Prześlij pliki” w oknie mediów zostawała pusta (bez przycisku „Wybierz pliki”).
			// dispose() i tak zdejmuje nasłuchy z kontekstem `this` (controller.off(null, null, this)).
			this.controller.on( 'select:activate select:deactivate', this.renderSelection, this );

			// Siatka: Cmd/Ctrl/Shift + klik zaznacza jak w Finderze, bez szukania przycisku „Zaznaczanie wielu”.
			// Jeden nasłuch w fazie capture: włączamy natywny tryb zaznaczania ZANIM core obsłuży klik –
			// wtedy core sam zrobi toggle (Cmd/Ctrl) albo zakres (Shift) zamiast otwierać edycję pliku.
			if ( this.controller.isModeActive && this.controller.isModeActive( 'grid' ) ) {
				this.onModifierClick = _.bind( this.modifierClick, this );
				this.browser.el.addEventListener( 'click', this.onModifierClick, true );
			}

			// Prawy klik na pliku → nasze menu. Element menu powstaje dopiero przy pierwszym użyciu.
			this.onContext = _.bind( this.contextMenu, this );
			this.browser.el.addEventListener( 'contextmenu', this.onContext );
		},

		modifierClick: function ( e ) {
			if ( ! ( e.metaKey || e.ctrlKey || e.shiftKey ) || this.controller.isModeActive( 'select' ) ) {
				return;
			}
			if ( ! e.target.closest || ! e.target.closest( '.attachments .attachment' ) || e.target.closest( 'button, input, a' ) ) {
				return;
			}
			var toggle = this.controller.el.querySelector( '.select-mode-toggle-button' );
			if ( toggle ) {
				toggle.click(); // natywna ścieżka: tryb + pasek „Usuń / Anuluj” jak po ręcznym kliknięciu
			}
		},

		remove: function () {
			store.trees = _.without( store.trees, this );
			this.browser.$el.off( '.bmgp' );
			if ( this.onModifierClick ) {
				this.browser.el.removeEventListener( 'click', this.onModifierClick, true );
			}
			this.browser.el.removeEventListener( 'contextmenu', this.onContext );
			this.closeMenu();
			if ( this.menuEl ) {
				this.menuEl.remove();
			}
			this.closePicker();
			return media.View.prototype.remove.apply( this, arguments );
		},

		isFiltered: function () {
			return '' !== this.active || !! this.activeTag;
		},

		/** Stałe elementy (nie przerysowujemy ich, żeby nie gubić fokusu w polach). */
		buildStatic: function () {
			var props = this.browser.collection.props;
			var current = ( props.get( 'orderby' ) || 'date' ) + ':' + ( props.get( 'order' ) || 'DESC' ).toUpperCase();

			var sort = el( 'select', { className: 'bmgp-sort', 'aria-label': 'Sortowanie' } );
			_.each( SORTS, function ( s ) {
				sort.appendChild( el( 'option', { value: s[ 0 ], text: s[ 1 ], selected: s[ 0 ] === current ? 'selected' : null } ) );
			} );

			this.filterBar = el( 'div', { className: 'bmgp-filterbar' } );
			this.list = el( 'ul', { className: 'bmgp-list', role: 'tree', 'aria-label': 'Katalogi' } );
			this.tagFilter = el( 'input', { type: 'search', className: 'bmgp-tag-filter', placeholder: 'Szukaj tagu…' } );
			this.tagList = el( 'ul', { className: 'bmgp-list bmgp-taglist', 'aria-label': 'Tagi' } );
			this.selBar = el( 'div', { className: 'bmgp-selbar', hidden: 'hidden' } );
			// Pola, które przeżywają przerysowanie list (nie gubią wpisanego tekstu).
			this.findRoot = 0;
			this.findInput = el( 'input', { type: 'search', className: 'bmgp-find-input', autocomplete: 'off' } );
			this.promoInput = el( 'input', {
				type: 'search',
				className: 'bmgp-find-input bmgp-promo-input',
				autocomplete: 'off',
				placeholder: 'Szukaj promocji…',
				'aria-label': 'Szukaj promocji',
			} );
			this.pickMode = '';
			this.pickIndex = 0;
			this.pickInput = el( 'input', { type: 'search', className: 'bmgp-pick-input', autocomplete: 'off' } );
			this.pickList = el( 'ul', { className: 'bmgp-pick-list', role: 'listbox' } );
			this.picker = el( 'div', { className: 'bmgp-picker' }, [ this.pickInput, this.pickList ] );
			this.pickHost = 'bar'; // 'bar' = pasek zaznaczenia, 'menu' = menu prawego kliku
			// Natywne nasłuchy zamiast `events`: wybierak bywa przenoszony do menu poza elementem panelu.
			this.pickInput.addEventListener( 'input', _.bind( this.renderPicker, this ) );
			this.pickInput.addEventListener( 'keydown', _.bind( this.onPickKey, this ) );
			this.pickList.addEventListener( 'click', _.bind( this.onPickClick, this ) );
			this.notice = '';

			var section = function ( title, button ) {
				return el( 'div', { className: 'bmgp-head' }, [ el( 'span', { className: 'bmgp-title', text: title } ), button ] );
			};

			_.each(
				[
					section(
						'Katalogi',
						data.canManage ? el( 'button', { type: 'button', className: 'button button-small bmgp-new-folder', text: '+ Nowy' } ) : null
					),
					sort,
					this.filterBar,
					this.list,
					section( 'Tagi', el( 'button', { type: 'button', className: 'button button-small bmgp-new-tag', text: '+ Nowy' } ) ),
					this.tagFilter,
					this.tagList,
					this.selBar,
				],
				function ( node ) {
					this.el.appendChild( node );
				},
				this
			);
		},

		render: function () {
			// Aktywny folder/tag usunięty w międzyczasie → wróć do „wszystkich”.
			if ( '' !== this.active && 'none' !== this.active && ! folderById( this.active ) ) {
				this.applyFilter( '', this.activeTag );
			}
			if ( this.activeTag && ! tagById( this.activeTag ) ) {
				this.applyFilter( this.active, 0 );
			}
			// Obie listy dzielą wysokość panelu: gdy jedna się na chwilę opróżnia, druga rośnie
			// i przeglądarka zeruje jej przewinięcie – zapamiętaj obie przed przerysowaniem.
			var keep = [ this.list.scrollTop, this.tagList.scrollTop ];
			this.renderFolders();
			this.renderTags();
			this.renderFilterBar();
			this.renderSelection();
			this.renderMobile();
			this.list.scrollTop = keep[ 0 ];
			this.tagList.scrollTop = keep[ 1 ];
			return this;
		},

		renderMobile: function () {
			var sel = this.mobileSelect;
			if ( ! sel ) {
				return;
			}
			var opt = function ( parent, value, label ) {
				parent.appendChild( el( 'option', { value: value, text: label } ) );
			};
			sel.textContent = '';
			var dirs = el( 'optgroup', { label: 'Katalogi' } );
			opt( dirs, 'f:', 'Wszystkie pliki (' + store.state.total + ')' );
			opt( dirs, 'f:none', 'Bez katalogu (' + store.state.none + ')' );
			( function walk( parent, depth ) {
				_.each( childrenOf( parent ), function ( f ) {
					opt( dirs, 'f:' + f.id, new Array( depth + 1 ).join( '\u00a0\u00a0\u00a0' ) + f.name + ' (' + deepCount( f.id ) + ')' );
					walk( f.id, depth + 1 );
				} );
			} )( 0, 0 );
			sel.appendChild( dirs );
			_.each(
				[
					[ 'Promocje', campaigns(), '★ ' ],
					[ 'Tagi', plainTags(), '# ' ],
				],
				function ( g ) {
					if ( g[ 1 ].length ) {
						var group = el( 'optgroup', { label: g[ 0 ] } );
						_.each( g[ 1 ], function ( t ) {
							opt( group, 't:' + t.id, g[ 2 ] + t.name + ' (' + t.count + ')' );
						} );
						sel.appendChild( group );
					}
				}
			);
			var cur = this.activeTag ? 't:' + this.activeTag : 'f:' + this.active;
			sel.value = cur;
			if ( sel.value !== cur ) {
				sel.value = 'f:';
			}
		},

		/** Telefon: jeden wybór = jeden filtr (katalog albo promocja/tag). */
		onMobileFilter: function () {
			var v = this.mobileSelect.value;
			this.closeFind( true );
			if ( 0 === v.indexOf( 't:' ) ) {
				this.applyFilter( '', Number( v.slice( 2 ) ), { reset: true } );
			} else {
				var raw = v.slice( 2 );
				this.applyFilter( '' === raw || 'none' === raw ? raw : Number( raw ), 0, { reset: true } );
			}
			this.render();
		},

		renderFolders: function () {
			var list = this.list;
			var self = this;
			var focused = document.activeElement;
			if ( this.findRoot && ! folderById( this.findRoot ) ) {
				this.closeFind();
			}
			var prevBox = list.querySelector( '.bmgp-camplist' );
			this.campScroll = prevBox ? prevBox.scrollTop : null;
			var listScroll = list.scrollTop; // przerysowanie (klik w katalog/tag) nie przewija listy na górę
			list.textContent = '';
			list.appendChild( this.folderItem( '', 'Wszystkie pliki', store.state.total, 0, false ) );
			list.appendChild( this.folderItem( 'none', 'Bez katalogu', store.state.none, 0, false ) );
			list.appendChild( el( 'li', { className: 'bmgp-sep', role: 'presentation' } ) );

			if ( ! store.state.folders.length ) {
				list.appendChild( el( 'li', { className: 'bmgp-empty', text: 'Brak katalogów.' } ) );
			}
			( function walk( parent, depth ) {
				_.each( childrenOf( parent ), function ( f ) {
					var camps = f.id === store.state.promoRoot ? campaigns() : [];
					var hasKids = childrenOf( f.id ).length > 0 || camps.length > 0;
					list.appendChild( self.folderItem( f.id, f.name, deepCount( f.id ), depth, hasKids ) );
					if ( f.id === self.findRoot ) {
						list.appendChild( el( 'li', { className: 'bmgp-findrow', role: 'presentation', style: '--bmgp-depth:' + ( depth + 1 ) }, [ self.findInput ] ) );
					}
					if ( hasKids && self.isOpen( f.id, depth ) ) {
						walk( f.id, depth + 1 );
						self.renderCampaigns( camps, depth + 1 );
					}
				} );
			} )( 0, 0 );

			list.scrollTop = listScroll;
			// Pola przeżywają przerysowanie – oddaj im fokus, jeśli w nich pisano (bez przewijania listy).
			if ( focused === this.findInput || focused === this.promoInput ) {
				focused.focus( { preventScroll: true } );
			}

			$( list ).find( '.bmgp-item:not(.bmgp-tagitem)' ).droppable( {
				accept: '.attachment',
				tolerance: 'pointer',
				hoverClass: 'is-drop',
				drop: _.bind( this.onDropFolder, this ),
			} );
			$( list ).find( '.bmgp-tagitem' ).droppable( {
				accept: '.attachment',
				tolerance: 'pointer',
				hoverClass: 'is-drop',
				drop: _.bind( this.onDropTag, this ),
			} );
		},

		/**
		 * Promocje pod „Promocje”: wszystkie (najnowsze pierwsze) we własnym, przewijanym okienku,
		 * żeby dziesiątki promocji nie spychały Banerów i tagów. Od 9 pozycji – pole wyszukiwania.
		 */
		renderCampaigns: function ( camps, depth ) {
			var self = this;
			if ( ! camps.length ) {
				return;
			}
			var shown = camps;
			if ( camps.length > 8 ) {
				this.list.appendChild( el( 'li', { className: 'bmgp-findrow', role: 'presentation', style: '--bmgp-depth:' + depth }, [ this.promoInput ] ) );
				var q = this.promoInput.value.trim().toLowerCase();
				if ( q ) {
					shown = _.filter( camps, function ( t ) {
						return -1 !== t.name.toLowerCase().indexOf( q ) || t.id === self.activeTag;
					} );
				}
			}
			if ( ! shown.length ) {
				this.list.appendChild( el( 'li', { className: 'bmgp-empty', style: 'padding-left:' + ( 26 + depth * 14 ) + 'px', text: 'Brak pasujących promocji.' } ) );
				return;
			}
			var box = el( 'ul', { className: 'bmgp-list bmgp-camplist', role: 'group', 'aria-label': 'Promocje' } );
			_.each( shown, function ( t ) {
				box.appendChild( self.tagItem( t, depth ) );
			} );
			this.list.appendChild( el( 'li', { className: 'bmgp-campwrap', role: 'presentation' }, [ box ] ) );
			// Wymiary znane dopiero po ułożeniu strony (panel bywa rysowany przed wpięciem w okno).
			window.requestAnimationFrame( function () {
				box.classList.toggle( 'is-scroll', box.scrollHeight > box.clientHeight + 1 );
			} );
			if ( null !== this.campScroll ) {
				box.scrollTop = this.campScroll; // przerysowanie nie gubi miejsca przewinięcia
			} else {
				var act = box.querySelector( '.is-active' );
				if ( act ) {
					box.scrollTop = act.offsetTop - box.clientHeight / 2;
				}
			}
		},

		onPromoInput: _.debounce( function () {
			_.invoke( [ this ], 'renderFolders' );
		}, 150 ),

		onPromoKey: function ( e ) {
			if ( 27 === e.which ) {
				e.preventDefault();
				e.stopPropagation();
				this.promoInput.value = '';
				this.renderFolders();
			}
		},

		/** Domyślnie rozwinięty tylko pierwszy poziom; wybór użytkownika zapamiętujemy. */
		isOpen: function ( id, depth ) {
			return _.has( store.open, id ) ? store.open[ id ] : 0 === depth;
		},

		folderItem: function ( id, name, count, depth, hasKids ) {
			var isFolder = 'number' === typeof id;
			var active = String( this.active ) === String( id );
			var open = hasKids && this.isOpen( id, depth );
			var acts = null;
			var folder = isFolder ? folderById( id ) : null;
			var isRoot = !! folder && ! folder.parent;

			if ( isFolder && data.canManage ) {
				var isProducts = id === store.state.productsRoot;
				var isPromo = id === store.state.promoRoot;
				var isProduct = store.state.productsRoot && folder.parent === store.state.productsRoot;
				// Katalogi ze szkieletu to struktura sklepu – bez zmiany nazwy i usuwania z panelu
				// (krótszy pasek akcji = nazwa i lupka mieszczą się bez ścisku).
				acts = el( 'span', { className: 'bmgp-acts' }, [
					isProduct ? iconButton( 'import', 'download', 'Zaczytaj zdjęcia produktu ze sklepu' ) : null,
					iconButton( 'add', 'plus-alt2', isPromo ? 'Nowa promocja' : isProducts ? 'Dodaj produkt lub katalog (podfoldery tylko dla produktu ze sklepu)' : 'Dodaj podkatalog' ),
					folder.core ? null : iconButton( 'rename', 'edit', 'Zmień nazwę' ),
					folder.core ? null : iconButton( 'delete', 'trash', 'Usuń katalog' ),
				] );
			}
			var find = isRoot
				? el( 'button', {
						type: 'button',
						className: 'bmgp-find dashicons dashicons-search' + ( this.findRoot === id ? ' is-on' : '' ),
						title: 'Szukaj w „' + name + '”',
						'aria-label': 'Szukaj w „' + name + '”',
						'aria-pressed': this.findRoot === id ? 'true' : 'false',
						tabindex: '-1',
				  } )
				: null;

			return el(
				'li',
				{
					className: 'bmgp-item' + ( isRoot ? ' is-root' : '' ) + ( active ? ' is-active' : '' ),
					'data-folder': id,
					role: 'treeitem',
					tabindex: '0',
					'aria-selected': active ? 'true' : 'false',
					'aria-expanded': hasKids ? String( open ) : null,
					style: depth ? '--bmgp-depth:' + depth : null,
				},
				[
					hasKids
						? el( 'button', {
								type: 'button',
								className: 'bmgp-toggle' + ( open ? ' is-open' : '' ),
								'aria-label': open ? 'Zwiń' : 'Rozwiń',
								tabindex: '-1',
						  } )
						: el( 'span', { className: 'bmgp-toggle-spacer' } ),
					folder && folder.icon
						? el( 'span', { className: 'bmgp-icon dashicons dashicons-' + folder.icon, 'aria-hidden': 'true' } )
						: null,
					el( 'span', { className: 'bmgp-name', text: name, title: isFolder ? pathOf( id ) : name } ),
					find,
					acts,
					el( 'span', { className: 'bmgp-count', text: String( count ) } ),
				]
			);
		},

		/** Wiersz tagu – w sekcji „Tagi” (depth = null) albo jako kampania w drzewie. */
		tagItem: function ( t, depth ) {
			var active = t.id === this.activeTag;
			var inTree = null !== depth && undefined !== depth;
			var acts = [];
			if ( data.canManage ) {
				acts.push( iconButton( 'rename', 'edit', t.campaign ? 'Zmień nazwę promocji' : 'Zmień nazwę tagu' ) );
			}
			acts.push(
				t.campaign
					? iconButton( 'uncampaign', 'tag', 'Zamień w zwykły tag' )
					: iconButton( 'campaign', 'megaphone', 'Zrób z tego promocję (pokaże się w „Promocje”)' )
			);
			if ( data.canManage ) {
				acts.push( iconButton( 'delete', 'trash', t.campaign ? 'Usuń promocję (pliki zostają)' : 'Usuń tag' ) );
			}
			return el(
				'li',
				{
					className: 'bmgp-item bmgp-tagitem' + ( t.campaign ? ' bmgp-campaign' : '' ) + ( active ? ' is-active' : '' ),
					'data-tag': t.id,
					tabindex: '0',
					role: inTree ? 'treeitem' : 'option',
					'aria-selected': active ? 'true' : 'false',
					style: inTree ? '--bmgp-depth:' + depth : null,
				},
				[
					inTree ? el( 'span', { className: 'bmgp-toggle-spacer' } ) : null,
					el( 'span', { className: 'bmgp-hash', text: t.campaign ? '★' : '#' } ),
					el( 'span', { className: 'bmgp-name', text: t.name, title: t.name } ),
					el( 'span', { className: 'bmgp-acts' }, acts ),
					el( 'span', { className: 'bmgp-count', text: String( t.count ) } ),
				]
			);
		},

		renderTags: function () {
			var q = this.tagFilter.value.trim().toLowerCase();
			var tags = plainTags();
			var list = this.tagList;
			var self = this;

			this.tagFilter.hidden = tags.length <= 8;
			var listScroll = list.scrollTop;
			list.textContent = '';

			if ( ! tags.length ) {
				list.appendChild( el( 'li', { className: 'bmgp-empty', text: 'Brak tagów. Np. kolor (czarny) albo kanał (meta-ads).' } ) );
			}
			_.each( tags, function ( t ) {
				if ( q && -1 === t.name.toLowerCase().indexOf( q ) && t.id !== self.activeTag ) {
					return;
				}
				list.appendChild( self.tagItem( t, null ) );
			} );
			list.scrollTop = listScroll;

			$( list ).find( '.bmgp-tagitem' ).droppable( {
				accept: '.attachment',
				tolerance: 'pointer',
				hoverClass: 'is-drop',
				drop: _.bind( this.onDropTag, this ),
			} );
		},

		/** Pigułki aktywnych filtrów – widać od razu, co zawęża widok. */
		renderFilterBar: function () {
			var bar = this.filterBar;
			bar.textContent = '';
			if ( ! this.isFiltered() ) {
				bar.hidden = true;
				return;
			}
			bar.hidden = false;
			var pill = function ( cls, text, what ) {
				return el( 'span', { className: 'bmgp-pill' + cls }, [
					el( 'span', { className: 'bmgp-pill-text', text: text, title: text } ),
					el( 'button', { type: 'button', className: 'bmgp-pill-x', 'data-remove': what, 'aria-label': 'Zdejmij filtr ' + text, title: 'Zdejmij ten filtr', text: '×' } ),
				] );
			};
			if ( '' !== this.active ) {
				bar.appendChild( pill( '', 'none' === this.active ? 'Bez katalogu' : pathOf( this.active ), 'folder' ) );
			}
			if ( this.activeTag ) {
				var t = tagById( this.activeTag );
				bar.appendChild( pill( ' is-tag', ( t && t.campaign ? '★ ' : '#' ) + ( t ? t.name : '' ), 'tag' ) );
			}
			bar.appendChild(
				el( 'button', { type: 'button', className: 'bmgp-clear', title: 'Wyczyść filtry – pokaż wszystkie pliki' }, [
					el( 'span', { className: 'bmgp-clear-x', text: '×' } ),
					document.createTextNode( 'Wyczyść' ),
				] )
			);
		},

		/**
		 * Okno, w którym zaznaczenie służy samemu oknu – edycja/tworzenie galerii lub playlisty
		 * (wybór „dodaj”), galeria produktu WooCommerce. Tam pasek akcji nie wyskakuje przy zaznaczaniu;
		 * akcje zostają pod prawym przyciskiem i w przeciąganiu.
		 */
		isPickOnly: function () {
			if ( this.controller.isModeActive && this.controller.isModeActive( 'grid' ) ) {
				return false;
			}
			var state = this.controller.state && this.controller.state();
			var id = ( state && state.id ) || '';
			return ( this.selection && 'add' === this.selection.multiple ) ||
				/gallery|playlist/.test( id ) ||
				( media.frames && media.frames.product_gallery === this.controller );
		},

		/** Tryb „Zaznaczanie wielu” w Bibliotece (siatka). */
		isBulkMode: function () {
			return !! ( this.controller && this.controller.isModeActive && this.controller.isModeActive( 'select' ) );
		},

		/** Pasek akcji dla zaznaczenia + klasa na panelu (CSS chowa wtedy sekcję wgrywania – miejsce dla list). */
		renderSelection: function () {
			this.renderSelectionBar();
			this.el.classList.toggle( 'has-selection', ! this.selBar.hidden );
		},

		/** Pasek akcji dla zaznaczenia: do promocji / przenieś / dodaj tag / zdejmij tag + mały wybierak. */
		renderSelectionBar: function () {
			var n = this.selection && ! this.isPickOnly() ? this.selection.length : 0;
			var bar = this.selBar;
			var refocus = document.activeElement === this.pickInput;
			// W oknach z pojedynczym wyborem (np. obrazek produktu) pasek tylko by przeszkadzał.
			var inBar = this.pickMode && 'bar' === this.pickHost;
			if ( ! n || ( 1 === n && ! this.activeTag && ! this.isBulkMode() ) ) {
				bar.hidden = true;
				if ( inBar ) {
					this.closePicker();
					inBar = false;
				}
				if ( ! this.notice ) {
					return;
				}
			}
			bar.hidden = false;
			bar.textContent = '';
			if ( this.notice ) {
				bar.appendChild( el( 'p', { className: 'bmgp-notice', role: 'status', text: this.notice } ) );
			}
			if ( ! n ) {
				return;
			}
			bar.appendChild( el( 'p', { className: 'bmgp-selcount', text: 'Zaznaczone: ' + n + ' ' + plural( n, 'plik', 'pliki', 'plików' ) } ) );
			var t = this.activeTag ? tagById( this.activeTag ) : null;
			var self = this;
			var bulkBtn = function ( mode, text, title, extra ) {
				return el( 'button', {
					type: 'button',
					className: 'button button-small bmgp-bulk' + ( extra || '' ) + ( inBar && mode === self.pickMode ? ' is-on' : '' ),
					'data-bulk': mode,
					title: title,
					text: text,
				} );
			};
			bar.appendChild(
				el( 'div', { className: 'bmgp-bulk-btns' }, [
					bulkBtn( 'campaign', '★ Do promocji…', 'Dodaj zaznaczone do promocji (istniejącej albo nowej)', ' is-promo' ),
					bulkBtn( 'folder', 'Przenieś…', 'Przenieś zaznaczone do katalogu (tylko tam)' ),
					bulkBtn( 'folder-add', 'Też do…', 'Dodaj zaznaczone także do innego katalogu – zostaną też tam, gdzie są' ),
					bulkBtn( 'tag', 'Dodaj tag…', 'Dodaj zwykły tag (kolor, kanał, zespół…)' ),
					t
						? el( 'button', {
								type: 'button',
								className: 'button button-small bmgp-untag',
								title: 'Zdejmij z zaznaczonych: ' + t.name,
								text: 'Zdejmij ' + ( t.campaign ? '★ ' : '#' ) + t.name,
						  } )
						: null,
				] )
			);
			// Jednym klikiem do jednej z ostatnich promocji – bez otwierania wybieraka.
			var recent = campaigns().slice( 0, 3 );
			if ( recent.length && ! inBar ) {
				bar.appendChild(
					el( 'div', { className: 'bmgp-quicks' }, [ el( 'span', { className: 'bmgp-quicks-label', text: 'Ostatnie promocje:' } ) ].concat(
						_.map( recent, function ( c ) {
							return el( 'button', {
								type: 'button',
								className: 'bmgp-quick',
								'data-tag': c.id,
								title: 'Dodaj zaznaczone do promocji „' + c.name + '”',
								text: '★ ' + c.name,
							} );
						} )
					) )
				);
			}
			if ( inBar ) {
				bar.appendChild( this.picker );
				if ( refocus ) {
					this.pickInput.focus();
				}
			} else {
				bar.appendChild( el( 'p', { className: 'bmgp-hint', text: 'Albo przeciągnij pliki na folder, promocję lub tag. Z Alt (⌥) – plik zostanie też tam, gdzie był.' } ) );
			}
		},

		/* --- akcje dla zaznaczenia (wybierak) ------------------------------ */

		onBulk: function ( e ) {
			var mode = e.currentTarget.getAttribute( 'data-bulk' );
			this.closeMenu();
			if ( mode === this.pickMode && 'bar' === this.pickHost ) {
				this.closePicker();
				this.renderSelection();
				return;
			}
			this.openPicker( mode );
		},

		/** Wybierak (promocja / katalog / tag) w pasku zaznaczenia albo w menu prawego kliku. */
		openPicker: function ( mode, host ) {
			this.closePicker();
			this.pickHost = host || 'bar';
			this.pickMode = mode;
			this.pickIndex = 0;
			this.pickInput.value = '';
			this.pickInput.placeholder = {
				folder: 'Przenieś do… (szukaj katalogu)',
				'folder-add': 'Dodaj też do… (szukaj katalogu)',
				tag: 'Szukaj lub wpisz nowy tag…',
				campaign: 'Szukaj promocji lub wpisz nową…',
			}[ mode ];
			this.pickInput.setAttribute( 'aria-label', this.pickInput.placeholder );
			this.renderSelection(); // pasek odświeża stan przycisków (wybierak mógł z niego „wyjść” do menu)
			if ( 'menu' === this.pickHost ) {
				this.renderMenuPicker();
			}
			this.renderPicker();
			this.pickInput.focus();
			// Klik poza paskiem zamyka wybierak (menu ma własne zamykanie).
			if ( 'bar' === this.pickHost ) {
				var self = this;
				this.outside = function ( ev ) {
					if ( ! self.selBar.contains( ev.target ) ) {
						self.closePicker();
						self.renderSelection();
					}
				};
				document.addEventListener( 'mousedown', this.outside, true );
			}
		},

		closePicker: function () {
			this.pickMode = '';
			this.pickHost = 'bar';
			if ( this.outside ) {
				document.removeEventListener( 'mousedown', this.outside, true );
				this.outside = null;
			}
		},

		/** Opcje wybieraka dla bieżącej frazy. */
		pickOptions: function () {
			var q = this.pickInput.value.trim();
			var ql = q.toLowerCase();
			var hit = function ( label ) {
				return ! ql || -1 !== label.toLowerCase().indexOf( ql );
			};
			var out = [];
			if ( 'folder' === this.pickMode || 'folder-add' === this.pickMode ) {
				if ( 'folder' === this.pickMode && hit( 'Bez katalogu' ) ) {
					out.push( { kind: 'folder', id: 0, label: 'Bez katalogu', muted: true } );
				}
				( function walk( parent ) {
					_.each( childrenOf( parent ), function ( f ) {
						var path = pathOf( f.id );
						if ( hit( path ) ) {
							out.push( { kind: 'folder', id: f.id, label: path } );
						}
						walk( f.id );
					} );
				} )( 0 );
			} else {
				// „Do promocji…” = tylko promocje (najnowsze pierwsze), „Dodaj tag…” = tylko zwykłe tagi.
				var isPromo = 'campaign' === this.pickMode;
				var pool = isPromo ? campaigns() : plainTags();
				_.each( pool, function ( t ) {
					if ( hit( t.name ) ) {
						out.push( { kind: 'tag', id: t.id, campaign: t.campaign, label: ( t.campaign ? '★ ' : '# ' ) + t.name } );
					}
				} );
				var exact = _.find( pool, function ( t ) {
					return t.name.toLowerCase() === ql;
				} );
				if ( q && ! exact ) {
					// Zwykły tag o nazwie promocji (albo odwrotnie): serwer zwróci istniejący i – dla promocji – oznaczy go.
					var add = isPromo
						? { kind: 'new', name: q, campaign: true, label: '+ Nowa promocja „' + q + '”' }
						: { kind: 'new', name: q, campaign: false, label: '+ Nowy tag „' + q + '”' };
					// Enter bierze pierwszą opcję: gdy coś pasuje – istniejące (bez duplikatów), „+ Nowa” na końcu.
					if ( out.length ) {
						out.push( add );
					} else {
						out.unshift( add );
					}
				}
			}
			// Bez limitu: nawet setka promocji to lekki DOM, a lista ma własne przewijanie i wyszukiwanie.
			return out;
		},

		renderPicker: function () {
			var list = this.pickList;
			var opts = this.pickOptions();
			var self = this;
			this.pickOpts = opts;
			this.pickIndex = Math.min( this.pickIndex, Math.max( opts.length - 1, 0 ) );
			list.textContent = '';
			if ( ! opts.length ) {
				list.appendChild(
					el( 'li', {
						className: 'bmgp-empty',
						text: 'campaign' === this.pickMode && ! this.pickInput.value.trim() ? 'Brak promocji – wpisz nazwę nowej.' : 'Nic nie pasuje.',
					} )
				);
			}
			_.each( opts, function ( o, i ) {
				list.appendChild(
					el( 'li', {
						className: 'bmgp-pick-opt' + ( i === self.pickIndex ? ' is-hl' : '' ) + ( 'new' === o.kind ? ' is-new' : '' ) + ( o.muted ? ' is-muted' : '' ),
						role: 'option',
						'aria-selected': i === self.pickIndex ? 'true' : 'false',
						'data-i': i,
						title: o.label,
						text: o.label,
					} )
				);
			} );
		},

		onPickKey: function ( e ) {
			var n = ( this.pickOpts || [] ).length;
			if ( 27 === e.which ) {
				e.preventDefault();
				e.stopPropagation(); // nie zamykaj okna wp.media
				if ( 'menu' === this.pickHost ) {
					this.closeMenu();
				} else {
					this.closePicker();
					this.renderSelection();
				}
			} else if ( 13 === e.which ) {
				e.preventDefault();
				if ( n ) {
					this.pick( this.pickOpts[ this.pickIndex ] );
				}
			} else if ( 38 === e.which || 40 === e.which ) {
				e.preventDefault();
				if ( n ) {
					this.pickIndex = ( this.pickIndex + ( 40 === e.which ? 1 : -1 ) + n ) % n;
					this.renderPicker();
					var hl = this.pickList.querySelector( '.is-hl' );
					if ( hl ) {
						hl.scrollIntoView( { block: 'nearest' } );
					}
				}
			}
		},

		onPickClick: function ( e ) {
			var opt = e.target.closest( '.bmgp-pick-opt' );
			var o = opt && ( this.pickOpts || [] )[ Number( opt.getAttribute( 'data-i' ) ) ];
			if ( o ) {
				this.pick( o );
			}
		},

		pick: function ( o ) {
			var fromMenu = 'menu' === this.pickHost;
			var ids = fromMenu ? this.menuIds : this.selection ? this.selection.pluck( 'id' ) : [];
			var self = this;
			if ( ! ids || ! ids.length ) {
				return;
			}
			this.lastPickMode = this.pickMode; // closePicker / closeMenu go czyszczą
			if ( fromMenu ) {
				this.closeMenu();
			} else {
				this.closePicker();
				this.renderSelection();
			}
			if ( 'folder' === o.kind ) {
				var adding = 'folder-add' === this.lastPickMode;
				this.moveFiles( ids, o.id, adding ? 'add' : 'move' ).done( function () {
					var files = ids.length + ' ' + plural( ids.length, 'plik', 'pliki', 'plików' );
					var name = o.id ? folderById( o.id ).name : 'Bez katalogu';
					self.say( adding ? 'Dodano ' + files + ' także do „' + name + '”.' : 'Przeniesiono ' + files + ' do „' + name + '”.' );
				} );
			} else if ( 'tag' === o.kind ) {
				this.addTo( ids, tagById( o.id ) );
			} else {
				request( 'create', { tax: 'tag', name: o.name, campaign: o.campaign ? 1 : '' } )
					.done( function ( res ) {
						self.addTo( ids, tagById( res.id ), true );
					} )
					.fail( fail );
			}
		},

		/* --- menu prawego kliku ------------------------------------------- */

		/** Prawy klik: na zaznaczonym pliku = całe zaznaczenie, na innym = tylko ten plik (zaznaczenie bez zmian). */
		contextMenu: function ( e ) {
			if ( e.shiftKey ) {
				return; // Shift + prawy klik = zwykłe menu przeglądarki
			}
			var tile = e.target.closest && e.target.closest( '.attachments .attachment' );
			var id = tile ? Number( tile.getAttribute( 'data-id' ) ) : 0;
			if ( ! id ) {
				return;
			}
			e.preventDefault();
			_.invoke( store.trees, 'closeMenu' );
			this.menuIds = this.selection && this.selection.get( id ) && this.selection.length > 1 ? this.selection.pluck( 'id' ) : [ id ];
			this.menuModel = media.model.Attachment.get( id );
			this.menuX = e.clientX;
			this.menuY = e.clientY;
			this.renderMenuRoot();
		},

		menuShell: function () {
			if ( ! this.menuEl ) {
				this.menuEl = el( 'div', { className: 'bmgp-ctx', role: 'menu', hidden: 'hidden' } );
				this.menuEl.addEventListener( 'click', _.bind( this.onMenuClick, this ) );
				this.menuEl.addEventListener( 'contextmenu', function ( ev ) {
					ev.preventDefault();
				} );
				document.body.appendChild( this.menuEl );
			}
			this.menuEl.textContent = '';
			this.menuEl.hidden = false;
			var n = this.menuIds.length;
			this.menuEl.appendChild(
				el( 'div', {
					className: 'bmgp-ctx-head',
					text: 1 === n ? this.menuModel.get( 'title' ) || this.menuModel.get( 'filename' ) || 'Plik' : n + ' ' + plural( n, 'plik', 'pliki', 'plików' ) + ' (zaznaczenie)',
				} )
			);
			if ( ! this.menuOpen ) {
				this.menuOpen = true;
				var self = this;
				this.menuAway = function ( ev ) {
					if ( ev.type === 'keydown' ) {
						if ( 27 === ev.which ) {
							ev.preventDefault();
							ev.stopPropagation(); // nie zamykaj okna wp.media
							self.closeMenu();
						} else if ( ( 38 === ev.which || 40 === ev.which ) && ev.target.classList && ev.target.classList.contains( 'bmgp-ctx-item' ) ) {
							// ↑/↓ po pozycjach menu (w polu wyszukiwania strzałki obsługuje wybierak)
							ev.preventDefault();
							var items = _.toArray( self.menuEl.querySelectorAll( '.bmgp-ctx-item' ) );
							var i = items.indexOf( ev.target ) + ( 40 === ev.which ? 1 : -1 );
							items[ ( i + items.length ) % items.length ].focus();
						}
						return;
					}
					if ( ! self.menuEl.contains( ev.target ) ) {
						self.closeMenu();
					}
				};
				this.menuResize = function () {
					self.closeMenu();
				};
				document.addEventListener( 'mousedown', this.menuAway, true );
				document.addEventListener( 'keydown', this.menuAway, true );
				document.addEventListener( 'scroll', this.menuAway, true ); // przewinięcie poza menu
				window.addEventListener( 'resize', this.menuResize );
				window.addEventListener( 'blur', this.menuResize );
			}
			return this.menuEl;
		},

		renderMenuRoot: function () {
			var menu = this.menuShell();
			var n = this.menuIds.length;
			var item = function ( act, text, attrs ) {
				return el( 'button', _.extend( { type: 'button', className: 'bmgp-ctx-item', role: 'menuitem', 'data-act': act, text: text }, attrs || {} ) );
			};
			var recent = campaigns().slice( 0, 3 );
			var t = this.activeTag ? tagById( this.activeTag ) : null;

			menu.appendChild( el( 'div', { className: 'bmgp-ctx-label', text: 'Do promocji' } ) );
			_.each( recent, function ( c ) {
				menu.appendChild( item( 'promo', '★ ' + c.name, { 'data-tag': c.id, title: 'Dodaj do promocji „' + c.name + '”', className: 'bmgp-ctx-item is-promo' } ) );
			} );
			menu.appendChild( item( 'pick-campaign', recent.length ? 'Inna lub nowa promocja…' : 'Wybierz lub utwórz promocję…', { className: 'bmgp-ctx-item is-sub' } ) );
			menu.appendChild( el( 'div', { className: 'bmgp-ctx-sep', role: 'separator' } ) );
			menu.appendChild( item( 'pick-folder', 'Przenieś do katalogu…' ) );
			menu.appendChild( item( 'pick-folder-add', 'Dodaj też do katalogu…', { title: 'Plik zostanie także tam, gdzie jest teraz' } ) );
			// Wyjęcie z aktywnego katalogu – gdy któryś z plików w nim leży (np. kopia w drugim katalogu).
			var cur = 'number' === typeof this.active ? folderById( this.active ) : null;
			var inCur = cur && _.some( this.menuIds, function ( id ) {
				return _.some( foldersOf( media.model.Attachment.get( id ) ), function ( f ) {
					return within( f, cur.id );
				} );
			} );
			if ( inCur ) {
				menu.appendChild( item( 'unfolder', 'Wyjmij z „' + cur.name + '”', { title: 'Plik zostaje w pozostałych katalogach (jeśli to był jedyny – trafi do „Bez katalogu”)' } ) );
			}
			menu.appendChild( item( 'pick-tag', 'Dodaj tag…' ) );
			if ( t ) {
				menu.appendChild( item( 'untag', 'Zdejmij ' + ( t.campaign ? '★ ' : '#' ) + t.name, { title: 'Zdejmij z ' + ( 1 === n ? 'tego pliku' : 'zaznaczonych' ) } ) );
			}
			menu.appendChild( el( 'div', { className: 'bmgp-ctx-sep', role: 'separator' } ) );
			if ( 1 === n ) {
				menu.appendChild( item( 'edit', 'Edytuj plik' ) );
			}
			if ( 1 === n || data.canZip ) {
				menu.appendChild( item( 'download', 1 === n ? 'Pobierz' : 'Pobierz ZIP (' + n + ' ' + plural( n, 'plik', 'pliki', 'plików' ) + ')' ) );
			}
			menu.appendChild( item( 'copy', 1 === n ? 'Kopiuj adres URL' : 'Kopiuj adresy URL (' + n + ')' ) );
			if ( 1 === n ) {
				menu.appendChild( item( 'open', 'Otwórz w nowej karcie' ) );
			}
			this.placeMenu();
			var first = menu.querySelector( '.bmgp-ctx-item' );
			if ( first ) {
				first.focus( { preventScroll: true } );
			}
		},

		/** Wybierak w menu (promocja / katalog / tag) – ta sama logika co w pasku zaznaczenia. */
		renderMenuPicker: function () {
			var menu = this.menuShell();
			menu.appendChild( this.picker );
			this.placeMenu();
		},

		/** Pozycja przy kursorze; przy krawędzi ekranu menu otwiera się w drugą stronę. */
		placeMenu: function () {
			var m = this.menuEl;
			var w = m.offsetWidth;
			var h = m.offsetHeight;
			var x = this.menuX + w + 8 > window.innerWidth ? this.menuX - w : this.menuX;
			var y = this.menuY + h + 8 > window.innerHeight ? this.menuY - h : this.menuY;
			m.style.left = Math.max( 8, Math.min( x, window.innerWidth - w - 8 ) ) + 'px';
			m.style.top = Math.max( 8, Math.min( y, window.innerHeight - h - 8 ) ) + 'px';
		},

		closeMenu: function () {
			if ( ! this.menuOpen ) {
				return;
			}
			this.menuOpen = false;
			this.menuEl.hidden = true;
			if ( 'menu' === this.pickHost ) {
				this.closePicker();
			}
			document.removeEventListener( 'mousedown', this.menuAway, true );
			document.removeEventListener( 'keydown', this.menuAway, true );
			document.removeEventListener( 'scroll', this.menuAway, true );
			window.removeEventListener( 'resize', this.menuResize );
			window.removeEventListener( 'blur', this.menuResize );
		},

		onMenuClick: function ( e ) {
			var btn = e.target.closest( '.bmgp-ctx-item' );
			if ( ! btn ) {
				return;
			}
			var act = btn.getAttribute( 'data-act' );
			var ids = this.menuIds;
			var model = this.menuModel;
			var self = this;

			if ( 0 === act.indexOf( 'pick-' ) ) {
				this.openPicker( act.slice( 5 ), 'menu' );
				return;
			}
			this.closeMenu();
			if ( 'promo' === act ) {
				this.addTo( ids, tagById( Number( btn.getAttribute( 'data-tag' ) ) ) );
			} else if ( 'unfolder' === act && 'number' === typeof this.active ) {
				var from = folderById( this.active );
				this.moveFiles( ids, this.active, 'remove' ).done( function () {
					self.say( 'Wyjęto ' + ids.length + ' ' + plural( ids.length, 'plik', 'pliki', 'plików' ) + ' z „' + ( from ? from.name : '' ) + '”.' );
				} );
			} else if ( 'untag' === act && this.activeTag ) {
				this.tagFiles( ids, this.activeTag, 'remove' ).done( function () {
					self.say( 'Zdjęto z ' + ids.length + ' ' + plural( ids.length, 'pliku', 'plików', 'plików' ) + '.' );
				} );
			} else if ( 'edit' === act ) {
				if ( this.controller.isModeActive && this.controller.isModeActive( 'grid' ) ) {
					this.controller.trigger( 'edit:attachment', model ); // natywne okno edycji Biblioteki
				} else if ( model.get( 'editLink' ) ) {
					window.open( model.get( 'editLink' ), '_blank', 'noopener' );
				}
			} else if ( 'download' === act ) {
				// Serwer wysyła plik/ZIP jako załącznik; ukryty iframe = strona się nie przeładowuje.
				var frame = el( 'iframe', { hidden: 'hidden', title: 'Pobieranie', src: data.ajaxUrl + '?action=bmgp_download&nonce=' + encodeURIComponent( data.nonce ) + '&ids=' + ids.join( ',' ) } );
				document.body.appendChild( frame );
				setTimeout( function () {
					frame.remove();
				}, 120000 );
				this.say( 1 === ids.length ? 'Pobieranie pliku…' : 'Przygotowuję ZIP (' + ids.length + ' ' + plural( ids.length, 'plik', 'pliki', 'plików' ) + ')…' );
			} else if ( 'open' === act ) {
				window.open( model.get( 'url' ), '_blank', 'noopener' );
			} else if ( 'copy' === act ) {
				var urls = _.compact(
					_.map( ids, function ( id ) {
						return media.model.Attachment.get( id ).get( 'url' );
					} )
				).join( '\n' );
				copyText( urls ).then(
					function () {
						self.say( 1 === ids.length ? 'Skopiowano adres URL.' : 'Skopiowano ' + ids.length + ' adresów URL.' );
					},
					function () {
						window.prompt( 'Skopiuj adres(y):', urls );
					}
				);
			}
		},

		/** Dopięcie tagu/promocji do plików + komunikat; promocja → „Promocje” rozwinięte, żeby było widać potwierdzenie. */
		addTo: function ( ids, t, isNew ) {
			var self = this;
			var n = ids.length;
			if ( ! t ) {
				return;
			}
			if ( t.campaign && store.state.promoRoot && ! store.open[ store.state.promoRoot ] ) {
				store.open[ store.state.promoRoot ] = true;
				saveOpen();
				_.invoke( store.trees, 'renderFolders' );
			}
			this.tagFiles( ids, t.id, 'add', true ).done( function () {
				var files = n + ' ' + plural( n, 'plik', 'pliki', 'plików' );
				self.say(
					t.campaign
						? isNew
							? 'Utworzono promocję „' + t.name + '” (' + files + ').'
							: 'Dodano ' + files + ' do promocji „' + t.name + '”.'
						: 'Dodano tag „' + t.name + '” do: ' + files + '.'
				);
			} );
		},

		onQuick: function ( e ) {
			var ids = this.selection ? this.selection.pluck( 'id' ) : [];
			if ( ids.length ) {
				this.addTo( ids, tagById( Number( e.currentTarget.getAttribute( 'data-tag' ) ) ) );
			}
		},

		/** Krótki komunikat w pasku zaznaczenia. */
		say: function ( text ) {
			var self = this;
			this.notice = text;
			this.renderSelection();
			clearTimeout( this.noticeTimer );
			this.noticeTimer = setTimeout( function () {
				self.notice = '';
				self.renderSelection();
			}, 3000 );
		},

		/* --- lupka przy katalogu nadrzędnym --------------------------------- */

		onFind: function ( e ) {
			e.stopPropagation();
			var id = Number( $( e.currentTarget ).closest( '.bmgp-item' ).attr( 'data-folder' ) );
			if ( id === this.findRoot ) {
				this.closeFind();
				this.renderFolders();
				return;
			}
			this.findRoot = id;
			this.findInput.value = '';
			this.findInput.placeholder = 'Szukaj w „' + folderById( id ).name + '”…';
			this.findInput.setAttribute( 'aria-label', this.findInput.placeholder );
			this.applyFilter( id, 0, { reset: true } ); // lupka = czysty start w tym katalogu
			this.render();
			this.findInput.focus();
		},

		onFindInput: _.debounce( function () {
			var q = this.findInput.value.trim();
			var props = this.browser.collection.props;
			if ( q ) {
				props.set( 'search', q );
			} else {
				props.unset( 'search' );
			}
		}, 300 ),

		onFindKey: function ( e ) {
			if ( 27 === e.which ) {
				e.preventDefault();
				e.stopPropagation();
				this.closeFind();
				this.renderFolders();
			}
		},

		/** Zamyka lupkę i zdejmuje jej frazę z widoku (silent: frazę zdejmie applyFilter z reset). */
		closeFind: function ( silent ) {
			if ( ! this.findRoot ) {
				return;
			}
			this.findRoot = 0;
			if ( this.findInput.value ) {
				this.findInput.value = '';
				this.browser.collection.props.unset( 'search', silent ? { silent: true } : {} );
			}
		},

		/* --- filtrowanie -------------------------------------------------- */

		/**
		 * Natywne filtry WP zdejmowane przy zmianie kontekstu (klik w katalog / promocję).
		 * W oknach wp.media tylko fraza i data – typ pliku bywa tam narzucony (np. „tylko obrazy”).
		 */
		nativeKeys: function () {
			return this.controller && this.controller.isModeActive
				? [ 'search', 'type', 'uploadedTo', 'author', 'year', 'monthnum' ]
				: [ 'search', 'year', 'monthnum' ];
		},

		/** Czy poza samym katalogiem coś jeszcze zawęża widok (tag, lupka, natywne filtry). */
		hasExtraFilters: function () {
			var props = this.browser.collection.props;
			return !! this.activeTag || !! this.findRoot || _.some( this.nativeKeys(), function ( k ) {
				var v = props.get( k );
				return null !== v && undefined !== v && '' !== v;
			} );
		},

		/** Selecty i wyszukiwarka WP pokazują stan propów (zmienianych po cichu). */
		syncNative: function () {
			var tb = this.browser.toolbar;
			if ( ! tb ) {
				return;
			}
			_.each( [ 'filters', 'dateFilter' ], function ( name ) {
				var v = tb.get( name );
				if ( v && v.select ) {
					v.select();
				}
			} );
			var search = tb.get( 'search' );
			if ( search && search.el && 'value' in search.el ) {
				search.el.value = '';
			}
		},

		/**
		 * @param {string|number} folder '' | 'none' | id
		 * @param {number}        tag
		 * @param {Object}        [opts] reset: true = czysty start (zdejmuje natywne filtry i frazę)
		 */
		applyFilter: function ( folder, tag, opts ) {
			var props = this.browser.collection.props;
			var reset = !! ( opts && opts.reset );
			this.active = folder;
			this.activeTag = tag || 0;
			store.uploadFolder = folder;
			if ( reset ) {
				_.each( this.nativeKeys(), function ( k ) {
					props.unset( k, { silent: true } );
				} );
			}

			// unset zamiast '': z niestandardowym propem WP przestaje dopinać świeże uploady do widoku.
			// Zmieniamy po cichu i odpytujemy serwer raz (zamiast osobno dla folderu i tagu).
			if ( '' === folder ) {
				props.unset( 'bmgp_folder', { silent: true } );
			} else {
				props.set( 'bmgp_folder', folder, { silent: true } );
			}
			if ( this.activeTag ) {
				props.set( 'bmgp_tag', this.activeTag, { silent: true } );
			} else {
				props.unset( 'bmgp_tag', { silent: true } );
			}
			this.browser.collection._requery();
			if ( reset ) {
				this.syncNative();
			}
		},

		onSelect: function ( e ) {
			if ( $( e.target ).closest( '.bmgp-acts, .bmgp-toggle, .bmgp-find' ).length ) {
				return;
			}
			var $item = $( e.currentTarget );
			if ( $item.hasClass( 'bmgp-tagitem' ) ) {
				var tag = Number( $item.attr( 'data-tag' ) );
				var t = tagById( tag );
				if ( tag === this.activeTag ) {
					this.applyFilter( this.active, 0 ); // klik w aktywny tag = wyłącz
				} else if ( t && t.campaign ) {
					// Promocja = wszystkie jej pliki (slidery, banery, grafiki), z każdego folderu – czysty start.
					this.closeFind( true );
					this.applyFilter( '', tag, { reset: true } );
				} else {
					// Zwykły tag zawęża bieżący katalog.
					this.applyFilter( this.active, tag );
				}
			} else {
				var raw = $item.attr( 'data-folder' );
				var id = '' === raw || 'none' === raw ? raw : Number( raw );
				// Katalog = czysty start: sam katalog, bez tagu, lupki i natywnych filtrów WP.
				// Tag zawęża dopiero, gdy klikniesz go po wybraniu katalogu.
				if ( String( id ) === String( this.active ) && ! this.hasExtraFilters() ) {
					return;
				}
				this.closeFind( true );
				this.applyFilter( id, 0, { reset: true } );
			}
			this.render();
		},

		onClearFilters: function () {
			this.closeFind( true );
			this.applyFilter( '', 0, { reset: true } );
			this.render();
		},

		/** × na pigułce: zdejmuje tylko ten filtr. */
		onPillRemove: function ( e ) {
			if ( 'tag' === e.currentTarget.getAttribute( 'data-remove' ) ) {
				this.applyFilter( this.active, 0 );
			} else {
				this.closeFind( true );
				this.applyFilter( '', this.activeTag, { reset: ! this.activeTag } );
			}
			this.render();
		},

		onItemKey: function ( e ) {
			if ( 13 === e.which || 32 === e.which ) {
				e.preventDefault();
				this.onSelect( e );
			} else if ( 37 === e.which || 39 === e.which ) {
				// ← zwiń, → rozwiń
				var id = Number( $( e.currentTarget ).attr( 'data-folder' ) );
				var expanded = $( e.currentTarget ).attr( 'aria-expanded' ); // brak = brak dzieci
				if ( id && expanded && ( 'true' === expanded ) !== ( 39 === e.which ) ) {
					store.open[ id ] = 39 === e.which;
					saveOpen();
					_.invoke( store.trees, 'renderFolders' );
					this.$( '.bmgp-item[data-folder="' + id + '"]' ).trigger( 'focus' );
				}
			}
		},

		onToggle: function ( e ) {
			e.stopPropagation();
			var $item = $( e.currentTarget ).closest( '.bmgp-item' );
			var id = Number( $item.attr( 'data-folder' ) );
			store.open[ id ] = 'true' !== $item.attr( 'aria-expanded' );
			saveOpen();
			_.invoke( store.trees, 'renderFolders' );
		},

		onSort: function ( e ) {
			var parts = e.target.value.split( ':' );
			this.browser.collection.props.set( { orderby: parts[ 0 ], order: parts[ 1 ] } );
		},

		/* --- zarządzanie folderami i tagami -------------------------------- */

		onNewFolder: function () {
			this.createFolder( 0 );
		},

		createFolder: function ( parent ) {
			var isProduct = parent && parent === store.state.productsRoot;
			var name = window.prompt( isProduct ? 'Nazwa produktu lub katalogu (podfoldery Warianty / Zdjęcia sklepu / Slidery powstaną tylko, gdy nazwa pasuje do produktu w sklepie):' : parent ? 'Nazwa podkatalogu:' : 'Nazwa nowego katalogu:' );
			if ( name && name.trim() ) {
				if ( parent ) {
					store.open[ parent ] = true;
					saveOpen();
				}
				var self = this;
				request( 'create', { name: name.trim(), parent: parent } )
					.done( function ( res ) {
						if ( res.products && res.products.length ) {
							self.offerImport( res.id, res.products );
						}
					} )
					.fail( fail );
			}
		},

		/** Ręczne „zaczytaj zdjęcia” przy istniejącym folderze produktu – okienko także bez dopasowań (jest w nim wyszukiwarka). */
		importProduct: function ( folderId ) {
			var self = this;
			request( 'import_product', { folder: folderId } )
				.done( function ( res ) {
					self.offerImport( folderId, res.products || [] );
				} )
				.fail( fail );
		},

		/**
		 * Okienko: które produkty (najlepsze dopasowanie zaznaczone, reszta do wyboru, wyszukiwarka)
		 * i jak ułożyć warianty (osobny katalog na wariant albo wszystkie w „Warianty”).
		 * Ruszane są tylko pliki „Bez katalogu”.
		 */
		offerImport: function ( folderId, products ) {
			var self = this;
			var folder = folderById( folderId );
			var picked = {}; // id → produkt (zaznaczone przeżywają nowe wyszukiwanie)
			var mode = 'split';
			var shown = products;
			var first = _.find( products, function ( p ) {
				return p.images > 0;
			} );
			if ( first ) {
				picked[ first.id ] = first;
			}

			var search = el( 'input', { type: 'search', className: 'bmgp-dlg-search', placeholder: 'Szukaj innego produktu…', 'aria-label': 'Szukaj produktu', autocomplete: 'off' } );
			var list = el( 'ul', { className: 'bmgp-dlg-list', role: 'group', 'aria-label': 'Produkty' } );
			var variants = el( 'div', { className: 'bmgp-dlg-variants' } );
			var ok = el( 'button', { type: 'button', className: 'button button-primary', text: 'Wrzuć zdjęcia' } );
			var cancel = el( 'button', { type: 'button', className: 'button', text: 'Pomiń' } );
			var body = el( 'div', { className: 'bmgp-dlg-body' }, [
				search,
				list,
				variants,
				el( 'p', { className: 'bmgp-dlg-note', text: 'Ruszam tylko pliki „Bez katalogu” – te z innych folderów zostają na miejscu.' } ),
			] );
			var box = el( 'div', { className: 'bmgp-dlg', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Zdjęcia produktu' }, [
				el( 'h2', { className: 'bmgp-dlg-title', text: 'Zdjęcia produktu do „' + ( folder ? folder.name : '' ) + '”' } ),
				body,
				el( 'div', { className: 'bmgp-dlg-actions' }, [ cancel, ok ] ),
			] );
			var overlay = el( 'div', { className: 'bmgp-dlg-overlay' }, [ box ] );

			function meta( p ) {
				var bits = [];
				if ( 'variable' === p.type ) {
					bits.push( p.variants.length + ' ' + plural( p.variants.length, 'wariant', 'warianty', 'wariantów' ) );
				}
				bits.push( p.images ? p.images + ' ' + plural( p.images, 'zdjęcie', 'zdjęcia', 'zdjęć' ) : 'brak zdjęć' );
				if ( 'publish' !== p.status ) {
					bits.push( 'draft' === p.status ? 'szkic' : 'private' === p.status ? 'prywatny' : p.status );
				}
				return bits.join( ' · ' );
			}

			function renderList() {
				list.textContent = '';
				// Zaznaczone spoza bieżących wyników zostają na górze listy.
				var rows = _.values( _.omit( picked, _.pluck( shown, 'id' ) ) ).concat( shown );
				if ( ! rows.length ) {
					list.appendChild( el( 'li', { className: 'bmgp-dlg-empty', text: search.value.trim() ? 'Nic nie pasuje.' : 'Nie znalazłem produktu o nazwie „' + ( folder ? folder.name : '' ) + '” – wpisz nazwę wyżej.' } ) );
				}
				_.each( rows, function ( p ) {
					var box = el( 'input', { type: 'checkbox', value: p.id, checked: picked[ p.id ] ? 'checked' : null, disabled: p.images ? null : 'disabled' } );
					list.appendChild(
						el( 'li', { className: p.images ? '' : 'is-off' }, [
							el( 'label', {}, [ box, el( 'span', { className: 'bmgp-dlg-name', text: p.title } ), el( 'span', { className: 'bmgp-dlg-meta', text: meta( p ) } ) ] ),
						] )
					);
				} );
				renderVariants();
			}

			function renderVariants() {
				var labels = _.uniq( _.flatten( _.pluck( _.values( picked ), 'variants' ) ) );
				variants.textContent = '';
				variants.hidden = ! labels.length;
				if ( ! labels.length ) {
					return;
				}
				var names = labels.length > 6 ? labels.slice( 0, 6 ).join( ', ' ) + ' … (+' + ( labels.length - 6 ) + ')' : labels.join( ', ' );
				var radio = function ( value, text ) {
					return el( 'label', {}, [ el( 'input', { type: 'radio', name: 'bmgp-dlg-mode', value: value, checked: mode === value ? 'checked' : null } ), document.createTextNode( ' ' + text ) ] );
				};
				variants.appendChild( el( 'p', { className: 'bmgp-dlg-label', text: 'Zdjęcia wariantów:' } ) );
				variants.appendChild( radio( 'split', 'osobny katalog na każdy wariant: ' + names ) );
				variants.appendChild( radio( 'single', 'wszystkie razem w „Warianty”' ) );
			}

			function close() {
				document.removeEventListener( 'keydown', onKey, true );
				overlay.remove();
			}

			function onKey( e ) {
				if ( 27 === e.which ) {
					e.preventDefault();
					e.stopPropagation(); // nie zamykaj okna wp.media pod spodem
					close();
				}
			}

			var lookup = _.debounce( function () {
				var q = search.value.trim();
				request( 'import_product', { folder: folderId, q: q || ( folder ? folder.name : '' ) } ).done( function ( res ) {
					shown = res.products || [];
					renderList();
				} );
			}, 300 );

			list.addEventListener( 'change', function ( e ) {
				var id = Number( e.target.value );
				if ( e.target.checked ) {
					picked[ id ] = _.findWhere( shown, { id: id } ) || picked[ id ];
				} else {
					delete picked[ id ];
				}
				renderVariants();
			} );
			variants.addEventListener( 'change', function ( e ) {
				mode = e.target.value;
			} );
			search.addEventListener( 'input', lookup );
			cancel.addEventListener( 'click', close );
			overlay.addEventListener( 'mousedown', function ( e ) {
				if ( e.target === overlay ) {
					close();
				}
			} );
			var done = false;
			ok.addEventListener( 'click', function () {
				var ids = _.map( _.keys( picked ), Number );
				if ( done || ! ids.length ) {
					close();
					return;
				}
				ok.disabled = true;
				request( 'import_product', { folder: folderId, products: ids, variants: mode } )
					.done( function ( res ) {
						_.each( res.moved, function ( f, id ) {
							setFolders( media.model.Attachment.get( Number( id ) ), [ f ] );
						} );
						store.open[ folderId ] = true;
						saveOpen();
						_.invoke( store.trees, 'renderFolders' );
						var n = _.size( res.moved );
						body.textContent = '';
						body.appendChild( el( 'p', { className: 'bmgp-dlg-done', text: 'Przypisano ' + n + ' ' + plural( n, 'zdjęcie', 'zdjęcia', 'zdjęć' ) + '.' } ) );
						if ( res.skipped ) {
							body.appendChild( el( 'p', { className: 'bmgp-dlg-note', text: 'Pominięto ' + res.skipped + ' – są już w innych folderach.' } ) );
						}
						cancel.remove();
						done = true; // kolejny klik zamyka
						ok.disabled = false;
						ok.textContent = 'OK';
						ok.focus();
					} )
					.fail( function ( res ) {
						ok.disabled = false;
						fail( res );
					} );
			} );

			document.addEventListener( 'keydown', onKey, true );
			document.body.appendChild( overlay );
			renderList();
			search.focus();
		},

		onNewTag: function () {
			this.createTag( false );
		},

		/** Nowy tag albo kampania (kampania = tag z flagą, widoczny pod „Promocje”). */
		createTag: function ( campaign ) {
			var name = window.prompt(
				campaign ? 'Nazwa promocji, np. Black Friday 2026:' : 'Nazwa tagu, np. kolor (czarny) albo kanał (meta-ads):'
			);
			if ( ! name || ! name.trim() ) {
				return;
			}
			var existing = _.find( store.state.tags, function ( t ) {
				return t.name.toLowerCase() === name.trim().toLowerCase();
			} );
			if ( existing && ( existing.campaign || ! campaign ) ) {
				window.alert( ( existing.campaign ? 'Promocja „' : 'Tag „' ) + existing.name + '” już istnieje.' );
				return;
			}
			if ( campaign && store.state.promoRoot ) {
				store.open[ store.state.promoRoot ] = true;
				saveOpen();
			}
			// Istniejący zwykły tag o tej nazwie serwer po prostu oznaczy jako kampanię.
			request( 'create', { tax: 'tag', name: name.trim(), campaign: campaign ? 1 : '' } ).fail( fail );
		},

		onAction: function ( e ) {
			e.stopPropagation();
			var $item = $( e.currentTarget ).closest( '.bmgp-item' );
			var act = $( e.currentTarget ).attr( 'data-act' );
			var isTag = $item.hasClass( 'bmgp-tagitem' );
			var id = Number( $item.attr( isTag ? 'data-tag' : 'data-folder' ) );
			var item = isTag ? tagById( id ) : folderById( id );
			if ( ! item ) {
				return;
			}
			var tax = isTag ? 'tag' : 'folder';

			if ( 'import' === act ) {
				this.importProduct( id );
			} else if ( 'add' === act && id === store.state.promoRoot ) {
				this.createTag( true );
			} else if ( 'add' === act ) {
				this.createFolder( id );
			} else if ( 'campaign' === act || 'uncampaign' === act ) {
				if ( 'campaign' === act && store.state.promoRoot ) {
					store.open[ store.state.promoRoot ] = true;
					saveOpen();
				}
				request( 'campaign', { id: id, on: 'campaign' === act ? 1 : '' } ).fail( fail );
			} else if ( 'rename' === act ) {
				var name = window.prompt( isTag ? 'Nowa nazwa tagu:' : 'Nowa nazwa katalogu:', item.name );
				if ( name && name.trim() && name.trim() !== item.name ) {
					request( 'rename', { tax: tax, id: id, name: name.trim() } ).fail( fail );
				}
			} else if ( 'delete' === act ) {
				var msg = isTag
					? 'Usunąć tag „' + item.name + '”?\n\nPliki zostaną – zniknie tylko tag (' + item.count + ' ' + plural( item.count, 'plik', 'pliki', 'plików' ) + ').'
					: 'Usunąć katalog „' + item.name + '”?\n\nPliki nie zostaną usunięte – trafią do „Bez katalogu”, a podkatalogi przejdą poziom wyżej.';
				if ( window.confirm( msg ) ) {
					request( 'delete', { tax: tax, id: id } )
						.done( function () {
							media.model.Attachments.all.each( function ( m ) {
								if ( isTag && _.contains( m.get( 'bmgpTags' ), id ) ) {
									m.set( 'bmgpTags', _.without( m.get( 'bmgpTags' ), id ), { bmgp: true } );
								} else if ( ! isTag && _.contains( foldersOf( m ), id ) ) {
									setFolders( m, _.without( foldersOf( m ), id ) );
								}
							} );
						} )
						.fail( fail );
				}
			}
		},

		/* --- przeciąganie ------------------------------------------------- */

		makeDraggable: function ( e ) {
			var self = this;
			var onKey = null;
			$( e.currentTarget ).draggable( {
				appendTo: 'body',
				cursorAt: { top: 16, left: 16 },
				distance: 6,
				cancel: '.check, button, input',
				zIndex: 200000,
				helper: function () {
					var n = self.dragIds( this ).length;
					var label = n + ' ' + plural( n, 'plik', 'pliki', 'plików' );
					return el( 'div', { className: 'bmgp-drag', 'data-label': label, text: label } );
				},
				// Alt/⌥ w trakcie przeciągania = „dodaj też do katalogu” – podpis pod kursorem to pokazuje.
				start: function ( ev, ui ) {
					var helper = ui.helper[ 0 ];
					var paint = function ( alt ) {
						helper.textContent = ( alt ? '+ ' : '' ) + helper.getAttribute( 'data-label' ) + ( alt ? ' – dodaj też do katalogu' : '' );
						helper.classList.toggle( 'is-copy', alt );
					};
					paint( ev.altKey );
					onKey = function ( k ) {
						paint( k.altKey );
					};
					document.addEventListener( 'keydown', onKey, true );
					document.addEventListener( 'keyup', onKey, true );
				},
				stop: function () {
					document.removeEventListener( 'keydown', onKey, true );
					document.removeEventListener( 'keyup', onKey, true );
				},
			} );
		},

		/** Zaznaczone pliki, jeśli przeciągany jest wśród nich; inaczej tylko przeciągany. */
		dragIds: function ( node ) {
			var id = Number( $( node ).attr( 'data-id' ) );
			if ( this.selection && this.selection.get( id ) ) {
				return this.selection.pluck( 'id' );
			}
			return id ? [ id ] : [];
		},

		onDropFolder: function ( e, ui ) {
			var raw = $( e.target ).attr( 'data-folder' );
			var ids = this.dragIds( ui.draggable );
			if ( '' === raw || ! ids.length ) {
				return; // „Wszystkie pliki” to nie folder
			}
			var folder = 'none' === raw ? 0 : Number( raw );
			var alt = e.altKey || ( e.originalEvent && e.originalEvent.altKey );
			var self = this;
			if ( alt && folder ) {
				this.moveFiles( ids, folder, 'add' ).done( function () {
					self.say( 'Dodano ' + ids.length + ' ' + plural( ids.length, 'plik', 'pliki', 'plików' ) + ' także do „' + folderById( folder ).name + '”.' );
				} );
			} else {
				this.moveFiles( ids, folder );
			}
		},

		/**
		 * Katalogi plików + potwierdzenie na folderze.
		 * mode: 'move' (domyślnie; 0 = bez katalogu) | 'add' (zostają też dotychczasowe) | 'remove' (wyjęcie).
		 */
		moveFiles: function ( ids, folder, mode ) {
			var self = this;
			return request( 'assign', { ids: ids, folder: folder, mode: mode || 'move' } )
				.done( function ( res ) {
					_.each( res.folders || {}, function ( list, id ) {
						setFolders( media.model.Attachment.get( Number( id ) ), list );
					} );
					self.flash( '[data-folder="' + ( 'remove' === mode ? folder : folder || 'none' ) + '"]' );
				} )
				.fail( fail );
		},

		onDropTag: function ( e, ui ) {
			var ids = this.dragIds( ui.draggable );
			var tag = Number( $( e.target ).attr( 'data-tag' ) );
			if ( ids.length && tag ) {
				this.tagFiles( ids, tag, 'add', true );
			}
		},

		onUntagSelection: function () {
			if ( this.selection && this.activeTag ) {
				this.tagFiles( this.selection.pluck( 'id' ), this.activeTag, 'remove' );
				this.selection.reset();
			}
		},

		tagFiles: function ( ids, tag, mode, flash ) {
			var self = this;
			return request( 'tag', { ids: ids, tag: tag, mode: mode } )
				.done( function ( res ) {
					_.each( res.tags, function ( tags, id ) {
						media.model.Attachment.get( Number( id ) ).set( 'bmgpTags', tags, { bmgp: true } );
					} );
					if ( flash ) {
						self.flash( '[data-tag="' + tag + '"]' );
					}
				} )
				.fail( fail );
		},

		/** Krótkie potwierdzenie na elemencie listy (szukany po selektorze – lista jest już przerysowana). */
		flash: function ( sel ) {
			var $fresh = this.$( '.bmgp-item' + sel );
			$fresh.addClass( 'is-done' );
			setTimeout( function () {
				$fresh.removeClass( 'is-done' );
			}, 900 );
		},

		/** Czy plik pasuje do aktywnych filtrów panelu (folder z podfolderami + tag). */
		matches: function ( m ) {
			var folder = this.active;
			var list = foldersOf( m );
			if ( 'none' === folder && list.length ) {
				return false;
			}
			if ( 'number' === typeof folder && ! _.some( list, function ( f ) {
				return within( f, folder );
			} ) ) {
				// „Promocje” obejmują też pliki przypięte do dowolnej promocji (jak w PHP filter_query).
				var inPromo = folder === store.state.promoRoot && _.some( m.get( 'bmgpTags' ) || [], function ( id ) {
					var t = tagById( id );
					return t && t.campaign;
				} );
				if ( ! inPromo ) {
					return false;
				}
			}
			return ! this.activeTag || _.contains( m.get( 'bmgpTags' ) || [], this.activeTag );
		},
	} );

	/* ------------------------------------------------------------------ */
	/* Wpięcie panelu w każdą przeglądarkę załączników opartą o zapytanie   */
	/* ------------------------------------------------------------------ */

	var Browser = media.view.AttachmentsBrowser;
	var browserInit = Browser.prototype.initialize;

	Browser.prototype.initialize = function () {
		browserInit.apply( this, arguments );

		// Pomijamy np. edycję galerii (kolekcja bez zapytania do serwera).
		var props = this.collection && this.collection.props;
		if ( ! props || ! props.get( 'query' ) ) {
			return;
		}
		this.$el.addClass( 'bmgp-has-tree' );
		this.views.add( new Tree( { controller: this.controller, browser: this } ) );
	};

	/* ------------------------------------------------------------------ */
	/* Tagi w szczegółach pliku: etykiety + pole z podpowiedziami           */
	/* Zapis robi WP (ukryte pole attachments[ID][media_tag]) – raz,        */
	/* po wyjściu z pola albo po kliknięciu ×, nie przy każdym Enterze.     */
	/* ------------------------------------------------------------------ */

	function chipValues( $wrap ) {
		return $wrap.find( '.bmgp-chip-x' ).map( function () {
			return this.getAttribute( 'data-tag' );
		} ).get();
	}

	function addChip( $input ) {
		var $wrap = $input.closest( '.bmgp-chips' );
		var names = $input.val().split( ',' );
		var have = _.map( chipValues( $wrap ), function ( v ) {
			return v.toLowerCase();
		} );
		_.each( names, function ( raw ) {
			var name = raw.trim();
			if ( ! name || _.contains( have, name.toLowerCase() ) ) {
				return;
			}
			// Ujednolicenie z istniejącym tagiem (wielkość liter), żeby nie robić duplikatów.
			var known = _.find( store.state.tags, function ( t ) {
				return t.name.toLowerCase() === name.toLowerCase();
			} );
			name = known ? known.name : name;
			have.push( name.toLowerCase() );
			$input.before(
				el( 'span', { className: 'bmgp-chip', text: name }, [
					el( 'button', { type: 'button', className: 'bmgp-chip-x', 'data-tag': name, 'aria-label': 'Usuń tag ' + name, text: '×' } ),
				] )
			);
		} );
		$input.val( '' );
		syncChips( $wrap );
	}

	function syncChips( $wrap ) {
		$wrap.siblings( '.bmgp-chip-value' ).val( chipValues( $wrap ).join( ', ' ) );
		$wrap.attr( 'data-dirty', '1' ); // input[type=hidden] nie ma osobnego defaultValue, więc flaga
	}

	function saveChips( $wrap ) {
		if ( '1' === $wrap.attr( 'data-dirty' ) ) {
			$wrap.removeAttr( 'data-dirty' );
			$wrap.siblings( '.bmgp-chip-value' ).trigger( 'change' ); // AttachmentCompat zapisze formularz
		}
	}

	/* ------------------------------------------------------------------ */
	/* Katalogi w szczegółach pliku: etykiety (plik może być w kilku)       */
	/* + select „Dodaj do katalogu…”. Wartość = ukryte pole z ID po przecinku */
	/* (attachments[ID][bmgp_folders]), zapis natywnym save-attachment-compat. */
	/* ------------------------------------------------------------------ */

	function saveFolderChips( $field ) {
		var ids = $field.find( '.bmgp-fchip-x' ).map( function () {
			return this.getAttribute( 'data-folder' );
		} ).get();
		$field.find( '.bmgp-fchips-none' ).toggle( ! ids.length );
		$field.find( '.bmgp-folders-value' ).val( ids.join( ',' ) ).trigger( 'change' ); // AttachmentCompat zapisze formularz
	}

	// Faza capture: select nie może sam wywołać zapisu (zapisałby stan sprzed dodania etykiety).
	document.addEventListener(
		'change',
		function ( e ) {
			if ( ! e.target.classList || ! e.target.classList.contains( 'bmgp-folder-add' ) ) {
				return;
			}
			e.stopPropagation();
			var select = e.target;
			var id = Number( select.value );
			var $field = $( select ).parent();
			var $chips = $field.find( '.bmgp-fchips' );
			select.value = '0';
			if ( id <= 0 || $chips.find( '.bmgp-fchip-x[data-folder="' + id + '"]' ).length ) {
				return;
			}
			var path = pathOf( id );
			$chips.append(
				el( 'span', { className: 'bmgp-chip bmgp-fchip', title: path, text: path }, [
					el( 'button', { type: 'button', className: 'bmgp-fchip-x', 'data-folder': id, 'aria-label': 'Wyjmij z katalogu ' + path, text: '×' } ),
				] )
			);
			saveFolderChips( $field );
		},
		true
	);

	$( document ).on( 'click', '.bmgp-fchip-x', function ( e ) {
		e.preventDefault();
		var $field = $( this ).closest( '.bmgp-fchips' ).parent();
		$( this ).closest( '.bmgp-fchip' ).remove();
		saveFolderChips( $field );
	} );

	$( document )
		.on( 'keydown', '.bmgp-chip-input', function ( e ) {
			var $input = $( this );
			if ( 13 === e.which || 188 === e.which ) {
				e.preventDefault();
				addChip( $input );
			} else if ( 8 === e.which && '' === $input.val() ) {
				$input.prev( '.bmgp-chip' ).remove();
				syncChips( $input.closest( '.bmgp-chips' ) );
			}
		} )
		.on( 'focusout', '.bmgp-chip-input', function () {
			var $input = $( this );
			var $wrap = $input.closest( '.bmgp-chips' );
			if ( $input.val().trim() ) {
				addChip( $input );
			}
			saveChips( $wrap );
		} )
		.on( 'click', '.bmgp-chip-x', function ( e ) {
			e.preventDefault();
			var $wrap = $( this ).closest( '.bmgp-chips' );
			$( this ).closest( '.bmgp-chip' ).remove();
			syncChips( $wrap );
			saveChips( $wrap );
		} )
		.on( 'click', '.bmgp-chips', function ( e ) {
			if ( e.target === this ) {
				$( this ).find( '.bmgp-chip-input' ).trigger( 'focus' );
			}
		} );
} )( jQuery, _, window.wp, window.bmgpData );

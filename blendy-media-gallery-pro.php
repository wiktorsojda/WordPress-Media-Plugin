<?php
/**
 * Plugin Name: Zarządzanie Biblioteką
 * Description: Lekkie katalogi, tagi i promocje dla Biblioteki Mediów: drzewo w każdym oknie wp.media, przeciąganie na folder lub promocję, akcje masowe i menu pod prawym przyciskiem, wgrywanie od razu do folderu z tagiem, sortowanie wg wagi pliku.
 * Version:     2.10.1
 * Author:      Wiktor Sojda
 * Requires at least: 6.4
 * Requires PHP: 7.4
 * Text Domain: blendy-media-gallery-pro
 */

defined( 'ABSPATH' ) || exit;

final class Blendy_Media_Folders {

	const VERSION   = '2.10.1';
	const FOLDER    = 'media_folder';
	const TAG       = 'media_tag';
	const SIZE_META = '_blendy_attachment_filesize';
	const NONCE     = 'bmgp_admin';
	const OPT_VER   = 'bmgp_version';
	const OPT_ROOT  = 'bmgp_products_root'; // term_id folderu „Produkty”
	const OPT_PROMO = 'bmgp_promo_root';    // term_id folderu „Promocje” (pod nim w panelu lista kampanii)
	const CAMPAIGN  = 'bmgp_campaign';      // term meta tagu: 1 = kampania
	const POST_TAG  = '_bmgp_campaign_tag'; // post meta wpisu promocji: term_id jego kampanii

	public static function init() {
		add_action( 'init', array( __CLASS__, 'register_taxonomies' ) );
		add_action( 'admin_init', array( __CLASS__, 'maybe_upgrade' ) );

		add_action( 'add_attachment', array( __CLASS__, 'on_add_attachment' ) );
		add_action( 'edit_attachment', array( __CLASS__, 'store_filesize' ) );

		add_filter( 'ajax_query_attachments_args', array( __CLASS__, 'filter_query' ) );
		add_filter( 'posts_search', array( __CLASS__, 'search_by_tag' ), 10, 2 );

		add_filter( 'wp_prepare_attachment_for_js', array( __CLASS__, 'prepare_for_js' ), 10, 2 );
		add_filter( 'attachment_fields_to_edit', array( __CLASS__, 'fields_to_edit' ), 10, 2 );
		add_filter( 'attachment_fields_to_save', array( __CLASS__, 'fields_to_save' ), 10, 2 );

		add_action( 'wp_enqueue_media', array( __CLASS__, 'enqueue' ) );
		add_action( 'transition_post_status', array( __CLASS__, 'campaign_from_post' ), 10, 3 );

		foreach ( array( 'state', 'create', 'rename', 'delete', 'assign', 'tag', 'import_product', 'campaign', 'download' ) as $action ) {
			add_action( 'wp_ajax_bmgp_' . $action, array( __CLASS__, 'ajax_' . $action ) );
		}
	}

	/* ---------------------------------------------------------------------
	 * Taksonomie
	 * ------------------------------------------------------------------- */

	public static function register_taxonomies() {
		$common = array(
			'show_ui'               => true,
			'show_admin_column'     => true,
			'show_in_nav_menus'     => false,
			'show_tagcloud'         => false,
			'show_in_rest'          => false,
			'publicly_queryable'    => false, // brak archiwów na froncie i w sitemapach
			'query_var'             => false,
			'rewrite'               => false,
			'update_count_callback' => '_update_generic_term_count',
		);

		// Folder: „czym ten plik jest” – zwykle jeden, ale plik może leżeć w kilku naraz (od 2.10.0).
		register_taxonomy(
			self::FOLDER,
			'attachment',
			$common + array(
				'public'       => false, // własne pole zamiast surowego pola tekstowego WP
				'hierarchical' => true,
				'labels'       => array(
					'name'          => __( 'Katalogi mediów', 'blendy-media-gallery-pro' ),
					'singular_name' => __( 'Katalog', 'blendy-media-gallery-pro' ),
					'menu_name'     => __( 'Katalogi', 'blendy-media-gallery-pro' ),
					'add_new_item'  => __( 'Dodaj katalog', 'blendy-media-gallery-pro' ),
					'parent_item'   => __( 'Katalog nadrzędny', 'blendy-media-gallery-pro' ),
				),
			)
		);

		// Tagi: dowolnie wiele na plik (kampania, kolor, urządzenie, kanał…).
		// public=true, żeby WP zapisywał pole attachments[ID][media_tag] w szczegółach pliku.
		register_taxonomy(
			self::TAG,
			'attachment',
			$common + array(
				'public'       => true,
				'hierarchical' => false,
				'labels'       => array(
					'name'          => __( 'Tagi mediów', 'blendy-media-gallery-pro' ),
					'singular_name' => __( 'Tag', 'blendy-media-gallery-pro' ),
					'menu_name'     => __( 'Tagi', 'blendy-media-gallery-pro' ),
				),
			)
		);
	}

	/* ---------------------------------------------------------------------
	 * Instalacja / aktualizacja
	 * ------------------------------------------------------------------- */

	/**
	 * Szkielet katalogów nadrzędnych – w tej kolejności pokazywane w panelu (nie alfabetycznie).
	 * Celowo tylko trzy: resztę rozróżniają tagi (kampania, kolor, kanał), nie kolejne foldery.
	 * Format: nazwa => podkatalogi. „Produkty” to folder, którego podfoldery dostają własne podkatalogi.
	 */
	private static function skeleton() {
		return apply_filters(
			'bmgp_skeleton',
			array(
				'Produkty' => array(),
				'Promocje' => array(),
				'Banery'   => array(),
			)
		);
	}

	/** Ikony (dashicons) katalogów nadrzędnych ze szkieletu – subtelne wyróżnienie w drzewie. */
	private static function root_icons() {
		return apply_filters(
			'bmgp_root_icons',
			array(
				'Produkty' => 'products',
				'Promocje' => 'megaphone',
				'Banery'   => 'format-image',
			)
		);
	}

	/** Podfoldery tworzone automatycznie dla każdego nowego produktu (folder bezpośrednio w „Produkty”). Kolejność = kolejność w panelu. */
	private static function product_subfolders() {
		return apply_filters( 'bmgp_product_subfolders', array( 'Warianty', 'Zdjęcia sklepu', 'Slidery' ) );
	}

	public static function activate() {
		self::register_taxonomies();
		self::upgrade();
	}

	public static function maybe_upgrade() {
		if ( get_option( self::OPT_VER ) !== self::VERSION && current_user_can( 'activate_plugins' ) ) {
			self::upgrade();
		}
	}

	private static function upgrade() {
		$from = (string) get_option( self::OPT_VER, '' );
		self::replace_legacy_defaults();

		if ( self::folder_ids() ) {
			if ( version_compare( $from, '2.3.0', '<' ) ) {
				self::migrate_230();
			}
		} else {
			foreach ( self::skeleton() as $name => $children ) {
				$res = wp_insert_term( $name, self::FOLDER );
				if ( is_wp_error( $res ) ) {
					continue;
				}
				if ( 'Produkty' === $name ) {
					update_option( self::OPT_ROOT, (int) $res['term_id'], false );
				}
				if ( 'Promocje' === $name ) {
					update_option( self::OPT_PROMO, (int) $res['term_id'], false );
				}
				foreach ( $children as $child ) {
					wp_insert_term( $child, self::FOLDER, array( 'parent' => (int) $res['term_id'] ) );
				}
			}
		}

		// 2.4.0: folder „Promocje” zapamiętany po ID (zmiana nazwy nie zgubi listy kampanii).
		if ( ! get_option( self::OPT_PROMO ) ) {
			$promo = self::child_named( 'Promocje', 0 );
			if ( $promo ) {
				update_option( self::OPT_PROMO, $promo, false );
			}
		}

		self::backfill_filesizes();
		update_option( self::OPT_VER, self::VERSION, false );
	}

	/** Folder o danej nazwie bezpośrednio w $parent (0 = główny poziom) albo 0. */
	public static function child_named( $name, $parent ) {
		foreach ( self::children_of( $parent ) as $t ) {
			if ( self::decode( $t->name ) === $name ) {
				return (int) $t->term_id;
			}
		}
		return 0;
	}

	/** @return WP_Term[] */
	public static function children_of( $parent ) {
		$terms = get_terms(
			array(
				'taxonomy'   => self::FOLDER,
				'parent'     => (int) $parent,
				'hide_empty' => false,
			)
		);
		return is_wp_error( $terms ) ? array() : $terms;
	}

	/** Usuwa folder tylko, jeśli jest pusty i nie ma podfolderów. */
	private static function delete_if_empty( $term_id ) {
		$t = get_term( $term_id, self::FOLDER );
		if ( $t && ! is_wp_error( $t ) && ! $t->count && ! self::children_of( $term_id ) ) {
			wp_delete_term( $term_id, self::FOLDER );
		}
	}

	/** Dopilnowuje podfolderów produktu (brakujące tworzy). */
	private static function ensure_product_subfolders( $product_id ) {
		foreach ( self::product_subfolders() as $sub ) {
			if ( ! self::child_named( $sub, $product_id ) ) {
				wp_insert_term( $sub, self::FOLDER, array( 'parent' => (int) $product_id ) );
			}
		}
	}

	/**
	 * 2.3.0: nadrzędne tylko Produkty / Promocje / Banery, produkt = Warianty / Zdjęcia sklepu / Slidery.
	 * Nic z plikami nie znika: usuwamy wyłącznie PUSTE foldery domyślne z 2.1–2.2,
	 * „Packshoty” zmieniają nazwę na „Zdjęcia sklepu” (pliki zostają), niepusty „Lifestyle” zostaje.
	 */
	private static function migrate_230() {
		foreach ( array_keys( self::skeleton() ) as $name ) {
			if ( ! self::child_named( $name, 0 ) ) {
				wp_insert_term( $name, self::FOLDER );
			}
		}

		$root = self::child_named( 'Produkty', 0 );
		if ( $root ) {
			update_option( self::OPT_ROOT, $root, false );
		}

		foreach ( array( 'Marketing', 'Treści', 'Grafiki UI', 'Wideo' ) as $name ) {
			$id = self::child_named( $name, 0 );
			if ( $id ) {
				self::delete_if_empty( $id );
			}
		}
		if ( ! $root ) {
			return;
		}
		foreach ( array( 'Akcesoria', 'Zestawy' ) as $name ) {
			$id = self::child_named( $name, $root );
			if ( $id ) {
				self::delete_if_empty( $id );
			}
		}

		foreach ( self::children_of( $root ) as $product ) {
			$pid  = (int) $product->term_id;
			$pack = self::child_named( 'Packshoty', $pid );
			if ( $pack && ! self::child_named( 'Zdjęcia sklepu', $pid ) ) {
				wp_update_term( $pack, self::FOLDER, array( 'name' => 'Zdjęcia sklepu' ) );
			}
			$life = self::child_named( 'Lifestyle', $pid );
			if ( $life ) {
				self::delete_if_empty( $life );
			}
			self::ensure_product_subfolders( $pid );
		}
	}

	/** Wersja 2.0.0 zakładała płaską listę folderów. Jeśli wszystkie są puste i nietknięte – podmieniamy na nowy szkielet. */
	private static function replace_legacy_defaults() {
		$legacy = array( 'Miniatury', 'Zdjęcia produktów', 'Zdjęcia zestawów', 'Banery i kampanie', 'Ikony i grafiki', 'Blog', 'Wideo' );
		$terms  = get_terms(
			array(
				'taxonomy'   => self::FOLDER,
				'hide_empty' => false,
			)
		);
		if ( ! $terms || is_wp_error( $terms ) || count( $terms ) !== count( $legacy ) ) {
			return;
		}
		foreach ( $terms as $t ) {
			if ( $t->count || $t->parent || ! in_array( html_entity_decode( $t->name, ENT_QUOTES, 'UTF-8' ), $legacy, true ) ) {
				return;
			}
		}
		foreach ( $terms as $t ) {
			wp_delete_term( $t->term_id, self::FOLDER );
		}
	}

	private static function folder_ids() {
		$ids = get_terms(
			array(
				'taxonomy'   => self::FOLDER,
				'hide_empty' => false,
				'fields'     => 'ids',
			)
		);
		return is_wp_error( $ids ) ? array() : $ids;
	}

	/** Waga pliku dla starszych załączników (partiami, tylko brakujące). */
	private static function backfill_filesizes() {
		global $wpdb;
		$batch = 500;
		do {
			$ids = $wpdb->get_col(
				$wpdb->prepare(
					"SELECT p.ID FROM {$wpdb->posts} p
					 LEFT JOIN {$wpdb->postmeta} m ON m.post_id = p.ID AND m.meta_key = %s
					 WHERE p.post_type = 'attachment' AND m.meta_id IS NULL
					 LIMIT %d",
					self::SIZE_META,
					$batch
				)
			);
			foreach ( $ids as $id ) {
				// 0 = plik niedostępny; zapisujemy, żeby nie wracać do niego w pętli.
				$file = get_attached_file( (int) $id );
				update_post_meta( (int) $id, self::SIZE_META, ( $file && is_readable( $file ) ) ? (int) filesize( $file ) : 0 );
			}
		} while ( count( $ids ) === $batch );
	}

	/* ---------------------------------------------------------------------
	 * Upload i waga pliku
	 * ------------------------------------------------------------------- */

	public static function store_filesize( $post_id ) {
		$file = get_attached_file( $post_id );
		if ( $file && is_readable( $file ) ) {
			update_post_meta( $post_id, self::SIZE_META, (int) filesize( $file ) );
		}
	}

	public static function on_add_attachment( $post_id ) {
		self::store_filesize( $post_id );

		// Parametry dokleja panel do każdego uploadu (plupload BeforeUpload).
		// phpcs:disable WordPress.Security.NonceVerification -- async-upload.php weryfikuje własny nonce.
		$folder = isset( $_POST['bmgp_folder'] ) ? absint( $_POST['bmgp_folder'] ) : 0;
		if ( $folder && term_exists( $folder, self::FOLDER ) ) {
			wp_set_object_terms( $post_id, $folder, self::FOLDER );
		}
		if ( ! empty( $_POST['bmgp_tags'] ) ) {
			$tags = self::parse_tags( wp_unslash( $_POST['bmgp_tags'] ) );
			if ( $tags ) {
				wp_set_object_terms( $post_id, $tags, self::TAG, true );
			}
		}
		// phpcs:enable
	}

	private static function parse_tags( $raw ) {
		$tags = array_map( 'trim', explode( ',', sanitize_text_field( (string) $raw ) ) );
		return array_values( array_unique( array_filter( $tags, 'strlen' ) ) );
	}

	/* ---------------------------------------------------------------------
	 * Zapytania biblioteki
	 * ------------------------------------------------------------------- */

	/**
	 * WordPress odrzuca nieznane klucze z query[...] przed tym filtrem,
	 * więc nasze parametry czytamy bezpośrednio z żądania.
	 */
	public static function filter_query( $query ) {
		// phpcs:disable WordPress.Security.NonceVerification -- query-attachments sprawdza uprawnienie upload_files.
		$req = isset( $_REQUEST['query'] ) && is_array( $_REQUEST['query'] ) ? wp_unslash( $_REQUEST['query'] ) : array();
		// phpcs:enable

		$tax = array();

		if ( isset( $req['bmgp_folder'] ) && '' !== $req['bmgp_folder'] ) {
			$clause = self::folder_clause( $req['bmgp_folder'] );
			if ( $clause ) {
				$tax[] = $clause;
			}
		}

		if ( isset( $req['bmgp_tag'] ) && absint( $req['bmgp_tag'] ) ) {
			$tax[] = array(
				'taxonomy' => self::TAG,
				'terms'    => absint( $req['bmgp_tag'] ),
			);
		}

		if ( $tax ) {
			$query['tax_query'] = array_merge( isset( $query['tax_query'] ) ? (array) $query['tax_query'] : array(), $tax );
		}

		// JS sortuje po „filesizeInBytes” (pole modelu, więc kolejność zgadza się też po stronie klienta).
		if ( isset( $query['orderby'] ) && 'filesizeInBytes' === $query['orderby'] ) {
			$order = ( isset( $query['order'] ) && 'ASC' === strtoupper( $query['order'] ) ) ? 'ASC' : 'DESC';
			// OR + NOT EXISTS: pliki bez zapisanej wagi nie znikają z wyników.
			$query['meta_query'] = array(
				'relation'  => 'OR',
				'bmgp_size' => array(
					'key'  => self::SIZE_META,
					'type' => 'UNSIGNED',
				),
				array(
					'key'     => self::SIZE_META,
					'compare' => 'NOT EXISTS',
				),
			);
			$query['orderby']    = array(
				'bmgp_size' => $order,
				'ID'        => $order,
			);
		}

		return $query;
	}

	/**
	 * Warunek tax_query dla folderu – wspólny dla panelu i API.
	 *  - 'none' = pliki bez katalogu,
	 *  - folder = z podfolderami,
	 *  - „Promocje” = też pliki przypięte do dowolnej promocji (leżą w Produktach/Banerach).
	 *
	 * @param int|string $folder
	 * @return array|null
	 */
	public static function folder_clause( $folder ) {
		if ( 'none' === $folder ) {
			return array(
				'taxonomy' => self::FOLDER,
				'operator' => 'NOT EXISTS',
			);
		}
		$id = absint( $folder );
		if ( ! $id ) {
			return null;
		}
		$clause = array(
			'taxonomy'         => self::FOLDER,
			'terms'            => $id,
			'include_children' => true,
		);
		$camps  = $id === (int) get_option( self::OPT_PROMO, 0 ) ? self::campaign_ids() : array();
		return $camps
			? array(
				'relation' => 'OR',
				$clause,
				array(
					'taxonomy' => self::TAG,
					'terms'    => $camps,
				),
			)
			: $clause;
	}

	/** ID tagów oznaczonych jako promocja (kampania). */
	public static function campaign_ids() {
		$ids = get_terms(
			array(
				'taxonomy'   => self::TAG,
				'hide_empty' => false,
				'fields'     => 'ids',
				'meta_key'   => self::CAMPAIGN, // phpcs:ignore WordPress.DB.SlowDBQuery -- mała tabela termów.
			)
		);
		return is_wp_error( $ids ) ? array() : array_map( 'intval', $ids );
	}

	/**
	 * Wyszukiwarka mediów znajduje też:
	 *  - pliki z tagiem o pasującej nazwie,
	 *  - pliki z folderu o pasującej nazwie (razem z podfolderami) – „shav 2” → Produkty › Shav 2 › …,
	 *  - zdjęcia produktów WooCommerce o pasującej nazwie (główne, galeria, warianty).
	 * Tylko zapytania o załączniki w panelu.
	 */
	public static function search_by_tag( $search, $q ) {
		// Panel (admin-ajax) albo API bmgp/v1 (flaga bmgp_search) – nigdy front sklepu.
		if ( '' === $search || ! ( is_admin() || $q->get( 'bmgp_search' ) ) || 'attachment' !== $q->get( 'post_type' ) ) {
			return $search;
		}
		$term = trim( (string) $q->get( 's' ) );
		if ( '' === $term || ! preg_match( '/^\s*AND\s+(.+)$/s', $search, $m ) ) {
			return $search;
		}

		global $wpdb;
		$like = '%' . $wpdb->esc_like( $term ) . '%';
		$or   = array( $m[1] );

		// Tagi i foldery: term_taxonomy_id pasujących termów (+ wszystkie podfoldery).
		$tt_ids = array();
		foreach ( array( self::TAG, self::FOLDER ) as $tax ) {
			$found = get_terms(
				array(
					'taxonomy'   => $tax,
					'name__like' => $term,
					'hide_empty' => false,
					'fields'     => 'ids',
				)
			);
			foreach ( is_wp_error( $found ) ? array() : $found as $id ) {
				$ids = self::FOLDER === $tax ? array_merge( array( $id ), (array) get_term_children( $id, $tax ) ) : array( $id );
				foreach ( $ids as $tid ) {
					$t = get_term( (int) $tid, $tax );
					if ( $t && ! is_wp_error( $t ) ) {
						$tt_ids[] = (int) $t->term_taxonomy_id;
					}
				}
			}
		}
		if ( $tt_ids ) {
			$or[] = "{$wpdb->posts}.ID IN ( SELECT object_id FROM {$wpdb->term_relationships} WHERE term_taxonomy_id IN (" . implode( ',', array_unique( $tt_ids ) ) . ') )';
		}

		$product_images = self::product_images_matching( $like );
		if ( $product_images ) {
			$or[] = "{$wpdb->posts}.ID IN (" . implode( ',', $product_images ) . ')';
		}

		return count( $or ) > 1 ? ' AND ( ' . implode( ' OR ', $or ) . ' ) ' : $search;
	}

	/** ID zdjęć (główne, galeria, warianty) produktów, których nazwa pasuje do frazy. */
	private static function product_images_matching( $like ) {
		if ( ! apply_filters( 'bmgp_search_product_images', post_type_exists( 'product' ) ) ) {
			return array();
		}
		$images = self::product_images( wp_list_pluck( self::products_like( $like, 50 ), 'id' ) );
		return array_values( array_unique( array_merge( $images['packshots'], $images['variants'] ) ) );
	}

	/** Produkty WooCommerce, których nazwa zawiera frazę ($like już z %…%). */
	private static function products_like( $like, $limit ) {
		if ( ! post_type_exists( 'product' ) ) {
			return array();
		}
		global $wpdb;
		$rows = $wpdb->get_results(
			$wpdb->prepare(
				"SELECT ID, post_title FROM {$wpdb->posts}
				 WHERE post_type = 'product' AND post_status NOT IN ('trash','auto-draft') AND post_title LIKE %s
				 ORDER BY post_status = 'publish' DESC, ID ASC
				 LIMIT %d",
				$like,
				$limit
			)
		);
		return array_map(
			static function ( $r ) {
				return array(
					'id'    => (int) $r->ID,
					'title' => html_entity_decode( $r->post_title, ENT_QUOTES, 'UTF-8' ),
				);
			},
			$rows
		);
	}

	/**
	 * Zdjęcia produktów: packshots = zdjęcie główne + galeria, variants = zdjęcia wariantów.
	 *
	 * @return array{packshots:int[],variants:int[]}
	 */
	private static function product_images( array $product_ids, $with_labels = false ) {
		$out = array(
			'packshots' => array(),
			'variants'  => array(),
			'labels'    => array(), // id zdjęcia wariantu => „Czarny” / „Złoty · 3” (tylko z $with_labels)
		);
		$product_ids = array_filter( array_map( 'intval', $product_ids ) );
		if ( ! $product_ids ) {
			return $out;
		}
		global $wpdb;
		$in = implode( ',', $product_ids );

		// phpcs:disable WordPress.DB.PreparedSQL -- $in to same liczby całkowite.
		$rows = $wpdb->get_results(
			"SELECT 'packshots' AS kind, meta_value, 0 AS vid FROM {$wpdb->postmeta}
			 WHERE meta_key IN ('_thumbnail_id','_product_image_gallery') AND post_id IN ({$in})
			 UNION ALL
			 SELECT 'variants' AS kind, m.meta_value, v.ID AS vid FROM {$wpdb->posts} v
			 INNER JOIN {$wpdb->postmeta} m ON m.post_id = v.ID AND m.meta_key = '_thumbnail_id'
			 WHERE v.post_type = 'product_variation' AND v.post_status IN ('publish','private') AND v.post_parent IN ({$in})
			 ORDER BY vid"
		);
		// phpcs:enable

		foreach ( $rows as $row ) {
			foreach ( explode( ',', (string) $row->meta_value ) as $id ) {
				$id = (int) $id;
				if ( $id <= 0 ) {
					continue;
				}
				$out[ $row->kind ][ $id ] = $id;
				if ( $with_labels && (int) $row->vid && ! isset( $out['labels'][ $id ] ) ) {
					$out['labels'][ $id ] = self::variation_label( (int) $row->vid ); // to samo zdjęcie w kilku wariantach = pierwszy
				}
			}
		}
		// Zdjęcie wariantu bywa też w galerii – liczy się jako packshot.
		$out['variants']  = array_values( array_diff_key( $out['variants'], $out['packshots'] ) );
		$out['packshots'] = array_values( $out['packshots'] );
		$out['labels']    = array_intersect_key( $out['labels'], array_flip( $out['variants'] ) );
		return $out;
	}

	/** Nazwa wariantu z wartości atrybutów: „Czarny”, „Złoty · 3”. Pusta bez WooCommerce. */
	private static function variation_label( $variation_id ) {
		$v = function_exists( 'wc_get_product' ) ? wc_get_product( $variation_id ) : null;
		if ( ! $v || ! is_callable( array( $v, 'get_variation_attributes' ) ) ) {
			return '';
		}
		$parts = array();
		foreach ( $v->get_variation_attributes() as $key => $value ) {
			if ( '' === (string) $value ) {
				continue; // „dowolny” – nic nie wnosi do nazwy
			}
			$tax     = substr( $key, 10 ); // attribute_pa_kolor → pa_kolor
			$term    = taxonomy_exists( $tax ) ? get_term_by( 'slug', $value, $tax ) : null;
			$parts[] = $term ? $term->name : $value;
		}
		return self::decode( implode( ' · ', $parts ) );
	}

	/**
	 * Produkty do importu zdjęć, najlepiej pasujące pierwsze:
	 * cała nazwa = fraza, potem fraza jako całe słowa („Shav 2” nie łapie „Shav 20”),
	 * opublikowane przed szkicami, krótsza nazwa wyżej. Gdy nic nie pasuje całymi słowami
	 * (np. wpisywany początek słowa) – zwykłe „zawiera”.
	 *
	 * @return array<int,array{id:int,title:string,status:string,type:string,images:int,variants:string[]}>
	 */
	public static function find_products( $q, $limit = 8 ) {
		$q = trim( (string) $q );
		if ( '' === $q || ! post_type_exists( 'product' ) ) {
			return array();
		}
		global $wpdb;
		$rows = $wpdb->get_results(
			$wpdb->prepare(
				"SELECT ID, post_title, post_status FROM {$wpdb->posts}
				 WHERE post_type = 'product' AND post_status NOT IN ('trash','auto-draft') AND post_title LIKE %s
				 LIMIT 60",
				'%' . $wpdb->esc_like( $q ) . '%'
			)
		);
		$needle = mb_strtolower( $q );
		$word   = '/(?<![\\p{L}\\p{N}])' . preg_quote( $needle, '/' ) . '(?![\\p{L}\\p{N}])/u';
		$scored = array();
		$loose  = array();
		foreach ( $rows as $r ) {
			$title = self::decode( $r->post_title );
			$lower = mb_strtolower( $title );
			$score = ( $lower === $needle ? 0 : 1000 ) + ( 'publish' === $r->post_status ? 0 : 100 ) + mb_strlen( $title );
			$item  = array( (int) $r->ID, $title, $r->post_status, $score );
			if ( preg_match( $word, $lower ) ) {
				$item[] = true; // nazwa zawiera frazę jako całe słowa
				$scored[] = $item;
			} else {
				$loose[] = $item;
			}
		}
		$list = $scored ? $scored : $loose;
		usort(
			$list,
			static function ( $a, $b ) {
				return $a[3] - $b[3];
			}
		);
		$out = array();
		foreach ( array_slice( $list, 0, $limit ) as $p ) {
			$img   = self::product_images( array( $p[0] ), true );
			$type  = get_the_terms( $p[0], 'product_type' );
			$out[] = array(
				'id'       => $p[0],
				'title'    => $p[1],
				'status'   => $p[2],
				'type'     => ( $type && ! is_wp_error( $type ) ) ? $type[0]->slug : 'simple',
				'images'   => count( $img['packshots'] ) + count( $img['variants'] ),
				'variants' => array_values( array_unique( array_filter( $img['labels'] ) ) ),
				'word'     => ! empty( $p[4] ), // dopasowanie całymi słowami (a nie tylko „zawiera”)
			);
		}
		return $out;
	}

	/** Produkty pasujące do nazwy folderu (do pytania „wrzucić zdjęcia?”). */
	private static function product_matches_for( $folder_name ) {
		return self::find_products( $folder_name );
	}

	/* ---------------------------------------------------------------------
	 * Szczegóły pliku
	 * ------------------------------------------------------------------- */

	/** Termy pliku z cache (WP_Query w query-attachments wypełnia go hurtowo). */
	public static function terms_of( $post_id, $tax ) {
		$terms = get_the_terms( $post_id, $tax );
		return ( $terms && ! is_wp_error( $terms ) ) ? $terms : array();
	}

	public static function prepare_for_js( $response, $attachment ) {
		$folders                 = self::folder_ids_of( $attachment->ID );
		$response['bmgpFolders'] = $folders;
		$response['bmgpFolder']  = $folders ? $folders[0] : 0; // zgodność wstecz (pierwszy katalog)
		$response['bmgpTags']   = array_map( 'intval', wp_list_pluck( self::terms_of( $attachment->ID, self::TAG ), 'term_id' ) );
		return $response;
	}

	public static function fields_to_edit( $fields, $post ) {
		// Katalogi jako etykiety (plik może leżeć w kilku) + select „dodaj do katalogu”.
		// Wartość trzyma ukryte pole attachments[ID][bmgp_folders] (ID po przecinku), zapis w fields_to_save().
		$folders = self::folder_ids_of( $post->ID );
		$chips   = '';
		foreach ( $folders as $fid ) {
			$path   = self::folder_path( $fid );
			$chips .= sprintf(
				'<span class="bmgp-chip bmgp-fchip" title="%1$s">%2$s<button type="button" class="bmgp-fchip-x" data-folder="%3$d" aria-label="%4$s">×</button></span>',
				esc_attr( $path ),
				esc_html( $path ),
				(int) $fid,
				esc_attr( sprintf( /* translators: %s: folder */ __( 'Wyjmij z katalogu %s', 'blendy-media-gallery-pro' ), $path ) )
			);
		}
		$fields['bmgp_folder'] = array(
			'label' => __( 'Katalogi', 'blendy-media-gallery-pro' ),
			'input' => 'html',
			'html'  => sprintf(
				'<div class="bmgp-chips bmgp-fchips">%1$s%2$s</div>%3$s<input type="hidden" class="bmgp-folders-value" name="attachments[%4$d][bmgp_folders]" value="%5$s">',
				$folders ? '' : '<span class="bmgp-fchips-none">' . esc_html__( 'Bez katalogu', 'blendy-media-gallery-pro' ) . '</span>',
				$chips,
				wp_dropdown_categories(
					array(
						'taxonomy'          => self::FOLDER,
						'hide_empty'        => false,
						'hierarchical'      => true,
						'orderby'           => 'name',
						'name'              => '', // bez nazwy: nie trafia do formularza, wybór obsługuje JS
						'id'                => "attachments-{$post->ID}-bmgp_folder_add",
						'class'             => 'bmgp-folder-add',
						'show_option_none'  => __( '+ Dodaj do katalogu…', 'blendy-media-gallery-pro' ),
						'option_none_value' => 0,
						'echo'              => false,
					)
				),
				(int) $post->ID,
				esc_attr( implode( ',', $folders ) )
			),
		);

		// Tagi jako etykiety. Wartość trzyma ukryte pole o nazwie, którą WP sam zapisuje (attachments[ID][media_tag]).
		$names = wp_list_pluck( self::terms_of( $post->ID, self::TAG ), 'name' );
		$names = array_map(
			static function ( $n ) {
				return html_entity_decode( $n, ENT_QUOTES, 'UTF-8' );
			},
			$names
		);
		$chips = '';
		foreach ( $names as $name ) {
			$chips .= sprintf(
				'<span class="bmgp-chip">%1$s<button type="button" class="bmgp-chip-x" data-tag="%2$s" aria-label="%3$s">×</button></span>',
				esc_html( $name ),
				esc_attr( $name ),
				esc_attr( sprintf( /* translators: %s: tag */ __( 'Usuń tag %s', 'blendy-media-gallery-pro' ), $name ) )
			);
		}
		unset( $fields[ self::TAG ] );
		$fields['bmgp_tags'] = array(
			'label' => __( 'Tagi', 'blendy-media-gallery-pro' ),
			'input' => 'html',
			'html'  => sprintf(
				'<div class="bmgp-chips">%1$s<input type="text" class="bmgp-chip-input" list="bmgp-tag-list" placeholder="%2$s" autocomplete="off"></div><input type="hidden" class="bmgp-chip-value" name="attachments[%3$d][%4$s]" value="%5$s">',
				$chips,
				esc_attr__( 'dodaj tag + Enter', 'blendy-media-gallery-pro' ),
				(int) $post->ID,
				self::TAG,
				esc_attr( implode( ', ', $names ) )
			),
		);
		return $fields;
	}

	public static function fields_to_save( $post, $data ) {
		if ( ! current_user_can( 'edit_post', $post['ID'] ) ) {
			return $post;
		}
		if ( isset( $data['bmgp_folders'] ) ) {
			self::set_folders( (int) $post['ID'], explode( ',', (string) $data['bmgp_folders'] ) );
		} elseif ( isset( $data['bmgp_folder'] ) ) {
			self::set_folder( (int) $post['ID'], absint( $data['bmgp_folder'] ) ); // stary formularz (pojedynczy select)
		}
		return $post;
	}

	/** ID katalogów pliku (z cache termów). @return int[] */
	public static function folder_ids_of( $post_id ) {
		return array_map( 'intval', wp_list_pluck( self::terms_of( $post_id, self::FOLDER ), 'term_id' ) );
	}

	/** Ścieżka katalogu „Produkty › shav 2 › Slidery” (termy z cache). */
	public static function folder_path( $id ) {
		$names = array();
		$guard = 0;
		while ( $id && $guard++ < 20 ) {
			$t = get_term( $id, self::FOLDER );
			if ( ! $t || is_wp_error( $t ) ) {
				break;
			}
			array_unshift( $names, self::decode( $t->name ) );
			$id = (int) $t->parent;
		}
		return implode( ' › ', $names );
	}

	private static function set_folder( $attachment_id, $folder_id ) {
		self::set_folders( $attachment_id, $folder_id ? array( $folder_id ) : array() );
	}

	/** Pełny zestaw katalogów pliku (pusty = bez katalogu). Nieistniejące ID są pomijane. */
	private static function set_folders( $attachment_id, array $folder_ids ) {
		$ids = array();
		foreach ( array_unique( array_map( 'absint', $folder_ids ) ) as $fid ) {
			if ( $fid && term_exists( $fid, self::FOLDER ) ) {
				$ids[] = $fid;
			}
		}
		if ( $ids ) {
			wp_set_object_terms( $attachment_id, $ids, self::FOLDER );
		} else {
			wp_delete_object_term_relationships( $attachment_id, self::FOLDER );
		}
	}

	/* ---------------------------------------------------------------------
	 * Panel w oknie mediów
	 * ------------------------------------------------------------------- */

	public static function enqueue() {
		if ( ! is_admin() || ! current_user_can( 'upload_files' ) || wp_script_is( 'bmgp-admin', 'enqueued' ) ) {
			return;
		}
		$url = plugin_dir_url( __FILE__ ) . 'assets/';

		wp_enqueue_style( 'bmgp-admin', $url . 'admin.css', array(), self::VERSION );
		wp_enqueue_script(
			'bmgp-admin',
			$url . 'admin.js',
			array( 'media-views', 'jquery-ui-draggable', 'jquery-ui-droppable' ),
			self::VERSION,
			true
		);
		wp_localize_script(
			'bmgp-admin',
			'bmgpData',
			array(
				'ajaxUrl'   => admin_url( 'admin-ajax.php' ),
				'nonce'     => wp_create_nonce( self::NONCE ),
				'canManage' => current_user_can( self::manage_cap() ),
				'canZip'    => class_exists( 'ZipArchive' ),
				'state'     => self::state(),
			)
		);
	}

	public static function decode( $name ) {
		return html_entity_decode( $name, ENT_QUOTES, 'UTF-8' ); // escapowanie robi JS (textContent)
	}

	/** Drzewo folderów, tagi i liczniki – wysyłane raz przy ładowaniu i po każdej zmianie. */
	public static function state() {
		$folders = array();
		$terms   = get_terms(
			array(
				'taxonomy'   => self::FOLDER,
				'hide_empty' => false,
				'orderby'    => 'name',
			)
		);
		$root  = (int) get_option( self::OPT_ROOT, 0 );
		$icons = self::root_icons();
		// Kolejność: nadrzędne wg szkieletu, podfoldery produktu wg product_subfolders(), reszta alfabetycznie (po nich).
		$rank_root = array_flip( array_keys( self::skeleton() ) );
		$rank_sub  = array_flip( self::product_subfolders() );
		$parents   = array();
		foreach ( is_wp_error( $terms ) ? array() : $terms as $t ) {
			$parents[ (int) $t->term_id ] = (int) $t->parent;
		}
		foreach ( is_wp_error( $terms ) ? array() : $terms as $i => $t ) {
			$name   = self::decode( $t->name );
			$parent = (int) $t->parent;
			$rank   = 999;
			if ( ! $parent && isset( $rank_root[ $name ] ) ) {
				$rank = $rank_root[ $name ];
			} elseif ( $root && $parent && isset( $parents[ $parent ] ) && $parents[ $parent ] === $root && isset( $rank_sub[ $name ] ) ) {
				$rank = $rank_sub[ $name ];
			}
			$folders[] = array(
				'id'     => (int) $t->term_id,
				'name'   => $name,
				'parent' => $parent,
				'count'  => (int) $t->count,
				'icon'   => ( ! $parent && isset( $icons[ $name ] ) ) ? $icons[ $name ] : '',
				'core'   => ! $parent && isset( $rank_root[ $name ] ), // szkielet: bez zmiany nazwy/usuwania z panelu
				'_r'     => $rank * 100000 + $i, // get_terms zwraca już alfabetycznie – $i to porządek nazw
			);
		}
		usort(
			$folders,
			static function ( $a, $b ) {
				return $a['_r'] - $b['_r'];
			}
		);
		foreach ( $folders as &$f ) {
			unset( $f['_r'] );
		}
		unset( $f );

		// Tagi: najnowsze na górze – bieżące kampanie są zwykle świeżo założone.
		$tags  = array();
		$terms = get_terms(
			array(
				'taxonomy'   => self::TAG,
				'hide_empty' => false,
				'orderby'    => 'term_id',
				'order'      => 'DESC',
			)
		);
		foreach ( is_wp_error( $terms ) ? array() : $terms as $t ) {
			$tags[] = array(
				'id'       => (int) $t->term_id,
				'name'     => self::decode( $t->name ),
				'count'    => (int) $t->count,
				'campaign' => (bool) get_term_meta( $t->term_id, self::CAMPAIGN, true ), // meta jest w cache get_terms
			);
		}

		$total = 0;
		foreach ( (array) wp_count_posts( 'attachment' ) as $status => $n ) {
			if ( 'trash' !== $status ) {
				$total += (int) $n;
			}
		}

		$none = new WP_Query(
			array(
				'post_type'              => 'attachment',
				'post_status'            => 'inherit',
				'posts_per_page'         => 1,
				'fields'                 => 'ids',
				'update_post_meta_cache' => false,
				'update_post_term_cache' => false,
				'tax_query'              => array(
					array(
						'taxonomy' => self::FOLDER,
						'operator' => 'NOT EXISTS',
					),
				),
			)
		);

		// Pliki w kilku katalogach naraz: zestawy ich katalogów – panel odejmuje duplikaty
		// przy sumowaniu liczników z podkatalogami (zwykle pusta lista, jedno lekkie zapytanie).
		global $wpdb;
		$multi = array();
		$rows  = $wpdb->get_col( // phpcs:ignore WordPress.DB.DirectDatabaseQuery
			$wpdb->prepare(
				"SELECT GROUP_CONCAT(tt.term_id) FROM {$wpdb->term_relationships} tr
				INNER JOIN {$wpdb->term_taxonomy} tt ON tt.term_taxonomy_id = tr.term_taxonomy_id
				WHERE tt.taxonomy = %s GROUP BY tr.object_id HAVING COUNT(*) > 1 LIMIT 5000",
				self::FOLDER
			)
		);
		foreach ( (array) $rows as $row ) {
			$multi[] = array_map( 'intval', explode( ',', $row ) );
		}

		return array(
			'folders'      => $folders,
			'multi'        => $multi,
			'tags'         => $tags,
			'total'        => $total,
			'none'         => (int) $none->found_posts,
			'productsRoot' => $root,
			'promoRoot'    => (int) get_option( self::OPT_PROMO, 0 ),
		);
	}

	/* ---------------------------------------------------------------------
	 * Operacje wspólne: panel (AJAX) i API dla AI (REST, includes/rest.php)
	 * Uprawnienia do konkretnych plików (edit_post) sprawdzane tutaj.
	 * ------------------------------------------------------------------- */

	/**
	 * Nowy tag albo promocja. Istniejąca nazwa = istniejący tag (bez duplikatów);
	 * $campaign = true oznacza go dodatkowo jako promocję.
	 *
	 * @return int|WP_Error term_id
	 */
	public static function create_tag( $name, $campaign = false ) {
		$name = sanitize_text_field( (string) $name );
		if ( '' === $name ) {
			return new WP_Error( 'bmgp_name', __( 'Podaj nazwę.', 'blendy-media-gallery-pro' ) );
		}
		$res = wp_insert_term( $name, self::TAG );
		if ( is_wp_error( $res ) && 'term_exists' === $res->get_error_code() ) {
			$res = array( 'term_id' => (int) $res->get_error_data() );
		}
		if ( is_wp_error( $res ) ) {
			return $res;
		}
		if ( $campaign ) {
			update_term_meta( (int) $res['term_id'], self::CAMPAIGN, 1 );
		}
		return (int) $res['term_id'];
	}

	/**
	 * Nowy folder. W „Produkty” dostaje od razu podfoldery produktu i listę pasujących
	 * produktów WooCommerce (panel pyta, czy zaczytać ich zdjęcia).
	 *
	 * @return array{id:int,products:array}|WP_Error
	 */
	public static function create_folder( $name, $parent = 0 ) {
		$name   = sanitize_text_field( (string) $name );
		$parent = absint( $parent );
		if ( '' === $name ) {
			return new WP_Error( 'bmgp_name', __( 'Podaj nazwę.', 'blendy-media-gallery-pro' ) );
		}
		if ( $parent && ! term_exists( $parent, self::FOLDER ) ) {
			return new WP_Error( 'bmgp_parent', __( 'Katalog nadrzędny nie istnieje.', 'blendy-media-gallery-pro' ) );
		}
		$res = wp_insert_term( $name, self::FOLDER, $parent ? array( 'parent' => $parent ) : array() );
		if ( is_wp_error( $res ) ) {
			return $res;
		}
		$id       = (int) $res['term_id'];
		$root     = (int) get_option( self::OPT_ROOT, 0 );
		$products = array();
		if ( $root && $parent === $root ) {
			$products = self::product_matches_for( $name );
			// Podfoldery (Warianty / Zdjęcia sklepu / Slidery) tylko dla prawdziwego produktu ze sklepu.
			// Katalog typu „Strona sklepu” w „Produkty” zostaje zwykłym katalogem; podfoldery dołożą się
			// później same, jeśli zaczytasz do niego zdjęcia produktu (ikona ⬇).
			$is_product = false;
			foreach ( $products as $p ) {
				$is_product = $is_product || $p['word'];
			}
			if ( $is_product ) {
				self::ensure_product_subfolders( $id );
			}
		}
		return array(
			'id'       => $id,
			'products' => $products,
		);
	}

	/**
	 * Katalogi plików:
	 *  - 'move'   = przeniesienie (tylko ten katalog; 0 = bez katalogu),
	 *  - 'add'    = dodanie do katalogu, dotychczasowe zostają (plik w kilku naraz),
	 *  - 'remove' = wyjęcie z katalogu (razem z jego podkatalogami); ostatni katalog → bez katalogu.
	 *
	 * @return int[] ID faktycznie zmienionych plików.
	 */
	public static function move_files( array $ids, $folder, $mode = 'move' ) {
		$folder = (int) $folder;
		$moved  = array();
		$drop   = array();
		if ( 'remove' === $mode && $folder ) {
			$drop = array_map( 'intval', (array) get_term_children( $folder, self::FOLDER ) );
			$drop[] = $folder;
		}
		foreach ( array_unique( array_map( 'absint', $ids ) ) as $id ) {
			if ( ! $id || 'attachment' !== get_post_type( $id ) || ! current_user_can( 'edit_post', $id ) ) {
				continue;
			}
			if ( 'add' === $mode && $folder ) {
				self::set_folders( $id, array_merge( self::folder_ids_of( $id ), array( $folder ) ) );
			} elseif ( 'remove' === $mode ) {
				self::set_folders( $id, array_diff( self::folder_ids_of( $id ), $drop ) );
			} else {
				self::set_folder( $id, $folder );
			}
			$moved[] = $id;
		}
		return $moved;
	}

	/** Aktualne katalogi plików po zmianie. @return array<int,int[]> */
	public static function folders_map( array $ids ) {
		$out = array();
		foreach ( $ids as $id ) {
			clean_object_term_cache( $id, 'attachment' );
			$out[ $id ] = array_map( 'intval', wp_get_object_terms( $id, self::FOLDER, array( 'fields' => 'ids' ) ) );
		}
		return $out;
	}

	/** Dopięcie/zdjęcie tagu. @return array<int,int[]> aktualne tagi każdego zmienionego pliku. */
	public static function tag_files( array $ids, $tag, $remove = false ) {
		$out = array();
		foreach ( array_unique( array_map( 'absint', $ids ) ) as $id ) {
			if ( ! $id || 'attachment' !== get_post_type( $id ) || ! current_user_can( 'edit_post', $id ) ) {
				continue;
			}
			if ( $remove ) {
				wp_remove_object_terms( $id, (int) $tag, self::TAG );
			} else {
				wp_set_object_terms( $id, (int) $tag, self::TAG, true );
			}
			$out[ $id ] = array_map( 'intval', wp_get_object_terms( $id, self::TAG, array( 'fields' => 'ids' ) ) );
		}
		return $out;
	}

	/* ---------------------------------------------------------------------
	 * Pobieranie: 1 plik = sam plik, wiele = ZIP (strumieniowo, plik tymczasowy)
	 * ------------------------------------------------------------------- */

	public static function ajax_download() {
		check_ajax_referer( self::NONCE, 'nonce' );
		if ( ! current_user_can( 'upload_files' ) ) {
			wp_die( esc_html__( 'Brak uprawnień.', 'blendy-media-gallery-pro' ), '', array( 'response' => 403 ) );
		}
		$raw   = isset( $_GET['ids'] ) ? sanitize_text_field( wp_unslash( $_GET['ids'] ) ) : '';
		$limit = (int) apply_filters( 'bmgp_download_limit', 300 );
		$files = array();
		foreach ( array_slice( array_unique( array_filter( array_map( 'absint', explode( ',', $raw ) ) ) ), 0, $limit ) as $id ) {
			$path = 'attachment' === get_post_type( $id ) && current_user_can( 'read_post', $id ) ? get_attached_file( $id ) : '';
			if ( $path && is_readable( $path ) ) {
				$files[ $id ] = $path;
			}
		}
		if ( ! $files ) {
			wp_die( esc_html__( 'Nie znaleziono plików do pobrania.', 'blendy-media-gallery-pro' ), '', array( 'response' => 404 ) );
		}
		if ( function_exists( 'set_time_limit' ) ) {
			@set_time_limit( 0 ); // phpcs:ignore WordPress.PHP.NoSilencedErrors -- bywa zablokowane na hostingu
		}
		while ( ob_get_level() ) {
			ob_end_clean();
		}

		if ( 1 === count( $files ) ) {
			$path = reset( $files );
			self::send_file( $path, wp_basename( $path ), (string) get_post_mime_type( key( $files ) ) );
			exit;
		}
		if ( ! class_exists( 'ZipArchive' ) ) {
			wp_die( esc_html__( 'Serwer nie obsługuje ZIP – pobierz pliki pojedynczo.', 'blendy-media-gallery-pro' ), '', array( 'response' => 501 ) );
		}
		$tmp = wp_tempnam( 'bmgp-zip' );
		$zip = new ZipArchive();
		if ( true !== $zip->open( $tmp, ZipArchive::OVERWRITE ) ) {
			wp_die( esc_html__( 'Nie udało się przygotować ZIP.', 'blendy-media-gallery-pro' ), '', array( 'response' => 500 ) );
		}
		$used = array();
		foreach ( $files as $path ) {
			$name = wp_basename( $path );
			$base = pathinfo( $name, PATHINFO_FILENAME );
			$ext  = pathinfo( $name, PATHINFO_EXTENSION );
			for ( $i = 2; isset( $used[ strtolower( $name ) ] ); $i++ ) {
				$name = $base . '-' . $i . ( '' !== $ext ? '.' . $ext : '' ); // ta sama nazwa z różnych miesięcy
			}
			$used[ strtolower( $name ) ] = true;
			$zip->addFile( $path, $name );
			$zip->setCompressionName( $name, ZipArchive::CM_STORE ); // obrazy/wideo są już skompresowane – szybciej
		}
		$zip->close();
		self::send_file( $tmp, 'media-' . gmdate( 'Y-m-d-His' ) . '.zip', 'application/zip' );
		@unlink( $tmp ); // phpcs:ignore WordPress.PHP.NoSilencedErrors
		exit;
	}

	private static function send_file( $path, $name, $mime ) {
		nocache_headers();
		header( 'Content-Type: ' . ( $mime ? $mime : 'application/octet-stream' ) );
		header( 'Content-Disposition: attachment; filename="' . str_replace( '"', '', $name ) . '"; filename*=UTF-8\'\'' . rawurlencode( $name ) );
		header( 'Content-Length: ' . filesize( $path ) );
		header( 'X-Content-Type-Options: nosniff' );
		readfile( $path ); // phpcs:ignore WordPress.WP.AlternativeFunctions
	}

	/* ---------------------------------------------------------------------
	 * AJAX
	 * ------------------------------------------------------------------- */

	public static function manage_cap() {
		return apply_filters( 'bmgp_manage_capability', 'manage_categories' );
	}

	private static function guard( $cap ) {
		check_ajax_referer( self::NONCE, 'nonce' );
		if ( ! current_user_can( $cap ) ) {
			wp_send_json_error( array( 'message' => __( 'Brak uprawnień.', 'blendy-media-gallery-pro' ) ), 403 );
		}
	}

	private static function fail( $message ) {
		wp_send_json_error( array( 'message' => $message ), 400 );
	}

	/** Taksonomia z żądania: 'tag' albo (domyślnie) folder. */
	private static function req_tax() {
		// phpcs:ignore WordPress.Security.NonceVerification -- sprawdzane w guard().
		return ( isset( $_POST['tax'] ) && 'tag' === $_POST['tax'] ) ? self::TAG : self::FOLDER;
	}

	private static function req_ids() {
		// phpcs:ignore WordPress.Security.NonceVerification -- sprawdzane w guard().
		return isset( $_POST['ids'] ) ? array_values( array_filter( array_map( 'absint', (array) $_POST['ids'] ) ) ) : array();
	}

	public static function ajax_state() {
		self::guard( 'upload_files' );
		wp_send_json_success( array( 'state' => self::state() ) );
	}

	public static function ajax_create() {
		$tax = self::req_tax();
		// Nowy tag (kampanię) może założyć każdy, kto wgrywa pliki – i tak robi to przy uploadzie.
		self::guard( self::TAG === $tax ? 'upload_files' : self::manage_cap() );

		$name = isset( $_POST['name'] ) ? wp_unslash( $_POST['name'] ) : '';
		if ( self::TAG === $tax ) {
			$res = self::create_tag( $name, ! empty( $_POST['campaign'] ) );
			$res = is_wp_error( $res ) ? $res : array( 'id' => $res, 'products' => array() );
		} else {
			$res = self::create_folder( $name, isset( $_POST['parent'] ) ? absint( $_POST['parent'] ) : 0 );
		}
		if ( is_wp_error( $res ) ) {
			self::fail( $res->get_error_message() );
		}
		wp_send_json_success( $res + array( 'state' => self::state() ) );
	}

	/**
	 * Zaczytanie zdjęć produktu do jego folderu.
	 * Bez `products[]` – tylko podgląd dopasowań po nazwie folderu (do pytania w JS).
	 * Z `products[]` – przypisanie: główne + galeria → „Zdjęcia sklepu”, warianty → „Warianty”
	 * (gdy podfolderu brak – sam folder produktu). Ruszamy tylko pliki „Bez katalogu”.
	 */
	public static function ajax_import_product() {
		self::guard( 'upload_files' );
		$folder = isset( $_POST['folder'] ) ? absint( $_POST['folder'] ) : 0;
		$term   = $folder ? get_term( $folder, self::FOLDER ) : null;
		if ( ! $term || is_wp_error( $term ) ) {
			self::fail( __( 'Katalog nie istnieje.', 'blendy-media-gallery-pro' ) );
		}

		$products = isset( $_POST['products'] ) ? array_filter( array_map( 'absint', (array) $_POST['products'] ) ) : array();
		if ( ! $products ) {
			// Podgląd: dopasowania po nazwie folderu albo po frazie z wyszukiwarki okienka.
			$q = isset( $_POST['q'] ) ? sanitize_text_field( wp_unslash( $_POST['q'] ) ) : self::decode( $term->name );
			wp_send_json_success( array( 'products' => self::find_products( $q ) ) );
		}
		// 'split' = każdy wariant we własnym katalogu w „Warianty”, inaczej wszystkie razem.
		$split = isset( $_POST['variants'] ) && 'split' === $_POST['variants'];

		self::ensure_product_subfolders( $folder ); // import = to jest produkt, więc teraz podfoldery mają sens

		$map    = apply_filters(
			'bmgp_product_image_map',
			array(
				'packshots' => 'Zdjęcia sklepu',
				'variants'  => 'Warianty',
			)
		);
		$target = array();
		foreach ( $map as $kind => $sub ) {
			$child           = get_terms(
				array(
					'taxonomy'   => self::FOLDER,
					'parent'     => $folder,
					'name'       => $sub,
					'hide_empty' => false,
					'fields'     => 'ids',
				)
			);
			$target[ $kind ] = ( ! is_wp_error( $child ) && $child ) ? (int) $child[0] : $folder;
		}

		$moved   = array();
		$skipped = 0;
		$images  = self::product_images( $products, $split );
		$labels  = $images['labels'];
		unset( $images['labels'] );
		$by_name = array();
		foreach ( $images as $kind => $ids ) {
			foreach ( $ids as $id ) {
				if ( 'attachment' !== get_post_type( $id ) || ! current_user_can( 'edit_post', $id ) ) {
					continue;
				}
				if ( self::terms_of( $id, self::FOLDER ) ) {
					++$skipped; // już ma folder – nie zabieramy go z innego miejsca
					continue;
				}
				$dest = $target[ $kind ];
				if ( 'variants' === $kind && ! empty( $labels[ $id ] ) ) {
					$name = $labels[ $id ];
					if ( ! isset( $by_name[ $name ] ) ) {
						$sub = self::child_named( $name, $dest );
						if ( ! $sub ) {
							$res = wp_insert_term( $name, self::FOLDER, array( 'parent' => $dest ) );
							$sub = is_wp_error( $res ) ? $dest : (int) $res['term_id'];
						}
						$by_name[ $name ] = $sub;
					}
					$dest = $by_name[ $name ];
				}
				self::set_folder( $id, $dest );
				$moved[ $id ] = $dest;
			}
		}

		wp_send_json_success(
			array(
				'moved'   => (object) $moved,
				'skipped' => $skipped,
				'state'   => self::state(),
			)
		);
	}

	public static function ajax_rename() {
		self::guard( self::manage_cap() );
		$id   = isset( $_POST['id'] ) ? absint( $_POST['id'] ) : 0;
		$name = isset( $_POST['name'] ) ? sanitize_text_field( wp_unslash( $_POST['name'] ) ) : '';
		if ( ! $id || '' === $name ) {
			self::fail( __( 'Nieprawidłowe dane.', 'blendy-media-gallery-pro' ) );
		}
		$res = wp_update_term( $id, self::req_tax(), array( 'name' => $name ) );
		if ( is_wp_error( $res ) ) {
			self::fail( $res->get_error_message() );
		}
		wp_send_json_success( array( 'state' => self::state() ) );
	}

	public static function ajax_delete() {
		self::guard( self::manage_cap() );
		$tax = self::req_tax();
		$id  = isset( $_POST['id'] ) ? absint( $_POST['id'] ) : 0;
		$res = $id ? wp_delete_term( $id, $tax ) : false;
		if ( ! $res || is_wp_error( $res ) ) {
			self::fail( __( 'Nie udało się usunąć.', 'blendy-media-gallery-pro' ) );
		}
		foreach ( array( self::OPT_ROOT, self::OPT_PROMO ) as $opt ) {
			if ( self::FOLDER === $tax && (int) get_option( $opt ) === $id ) {
				delete_option( $opt );
			}
		}
		// Folder: pliki trafiają do „Bez katalogu”, podkatalogi przechodzą piętro wyżej. Tag: znika z plików.
		wp_send_json_success( array( 'state' => self::state() ) );
	}

	/** Przeniesienie plików do folderu (0 = bez katalogu). */
	public static function ajax_assign() {
		self::guard( 'upload_files' );
		$ids    = self::req_ids();
		$folder = isset( $_POST['folder'] ) ? absint( $_POST['folder'] ) : 0;
		$mode   = isset( $_POST['mode'] ) && in_array( $_POST['mode'], array( 'add', 'remove' ), true ) ? $_POST['mode'] : 'move';
		if ( ! $ids ) {
			self::fail( __( 'Nie wybrano plików.', 'blendy-media-gallery-pro' ) );
		}
		if ( ( $folder && ! term_exists( $folder, self::FOLDER ) ) || ( ! $folder && 'move' !== $mode ) ) {
			self::fail( __( 'Katalog nie istnieje.', 'blendy-media-gallery-pro' ) );
		}
		$moved = self::move_files( $ids, $folder, $mode );

		wp_send_json_success(
			array(
				'moved'   => $moved,
				'folders' => (object) self::folders_map( $moved ),
				'state'   => self::state(),
			)
		);
	}

	/** Dopięcie albo zdjęcie tagu z plików. Zwraca aktualne tagi każdego zmienionego pliku. */
	public static function ajax_tag() {
		self::guard( 'upload_files' );
		$ids    = self::req_ids();
		$tag    = isset( $_POST['tag'] ) ? absint( $_POST['tag'] ) : 0;
		$remove = isset( $_POST['mode'] ) && 'remove' === $_POST['mode'];
		if ( ! $ids || ! $tag || ! term_exists( $tag, self::TAG ) ) {
			self::fail( __( 'Nieprawidłowe dane.', 'blendy-media-gallery-pro' ) );
		}

		wp_send_json_success(
			array(
				'tags'  => (object) self::tag_files( $ids, $tag, $remove ),
				'state' => self::state(),
			)
		);
	}

	/** Oznaczenie tagu jako kampanii (on=1) albo zwykłego tagu (on=0). */
	public static function ajax_campaign() {
		self::guard( 'upload_files' );
		$id = isset( $_POST['id'] ) ? absint( $_POST['id'] ) : 0;
		if ( ! $id || ! term_exists( $id, self::TAG ) ) {
			self::fail( __( 'Tag nie istnieje.', 'blendy-media-gallery-pro' ) );
		}
		if ( empty( $_POST['on'] ) ) {
			delete_term_meta( $id, self::CAMPAIGN );
		} else {
			update_term_meta( $id, self::CAMPAIGN, 1 );
		}
		wp_send_json_success( array( 'state' => self::state() ) );
	}

	/* ---------------------------------------------------------------------
	 * Kampanie z wpisów promocji
	 * ------------------------------------------------------------------- */

	/**
	 * Nowy wpis promocji (także z MCP/REST) → kampania o tej samej nazwie, raz na wpis.
	 * Typy wpisów: filtr `bmgp_campaign_post_types` (domyślnie promocje shav.pl i shavwoman).
	 * Nieznany typ na danej domenie po prostu nie występuje – wtyczka nie zależy od motywu.
	 */
	public static function campaign_from_post( $new_status, $old_status, $post ) {
		if ( in_array( $new_status, array( 'auto-draft', 'trash', 'inherit' ), true ) || wp_is_post_revision( $post ) ) {
			return;
		}
		$types = (array) apply_filters( 'bmgp_campaign_post_types', array( 'promocje', 'shav_promo' ) );
		if ( ! in_array( $post->post_type, $types, true ) || get_post_meta( $post->ID, self::POST_TAG, true ) ) {
			return;
		}
		$name = trim( wp_strip_all_tags( $post->post_title ) );
		if ( '' === $name ) {
			return; // szkic bez tytułu – kampania powstanie przy kolejnym zapisie z tytułem
		}

		$res = wp_insert_term( $name, self::TAG );
		if ( is_wp_error( $res ) ) {
			if ( 'term_exists' !== $res->get_error_code() ) {
				return;
			}
			$res = array( 'term_id' => (int) $res->get_error_data() );
		}
		update_term_meta( (int) $res['term_id'], self::CAMPAIGN, 1 );
		update_post_meta( $post->ID, self::POST_TAG, (int) $res['term_id'] );
	}
}

Blendy_Media_Folders::init();
require_once __DIR__ . '/includes/rest.php';
Blendy_Media_Folders_REST::init();
register_activation_hook( __FILE__, array( 'Blendy_Media_Folders', 'activate' ) );

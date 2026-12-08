<?php
/**
 * Zarządzanie Biblioteką – REST API dla AI (MCP) i automatyzacji: `/wp-json/bmgp/v1/...`
 *
 * Logowanie: standardowe uwierzytelnianie WordPressa – hasło aplikacji (HTTP Basic
 * `login:hasło-aplikacji`) albo ciasteczko + nonce. Wtyczka nie ma własnych tokenów (od 2.8.0).
 * Uprawnienia jak w panelu:
 * odczyt / przenoszenie / tagowanie = `upload_files` (+ `edit_post` dla każdego pliku),
 * nowe foldery i zmiana nazw = `manage_categories` (filtr `bmgp_manage_capability`).
 *
 * Folder można podać jako ID albo ścieżkę „Produkty/shav 2/Slidery” (także z „›”),
 * tag/promocję jako ID albo nazwę. Promocja = tag z flagą (term meta `bmgp_campaign`).
 *
 * @package Blendy_Media_Folders
 */

defined( 'ABSPATH' ) || exit;

final class Blendy_Media_Folders_REST {

	const NS = 'bmgp/v1';

	public static function init() {
		add_action( 'rest_api_init', array( __CLASS__, 'routes' ) );
	}

	public static function routes() {
		$read   = array( __CLASS__, 'can_upload' );
		$manage = array( __CLASS__, 'can_manage' );
		$ids    = array(
			'type'     => 'array',
			'items'    => array( 'type' => 'integer' ),
			'required' => true,
		);

		register_rest_route(
			self::NS,
			'/state',
			array(
				'methods'             => 'GET',
				'callback'            => array( __CLASS__, 'get_state' ),
				'permission_callback' => $read,
			)
		);

		register_rest_route(
			self::NS,
			'/media',
			array(
				'methods'             => 'GET',
				'callback'            => array( __CLASS__, 'get_media' ),
				'permission_callback' => $read,
				'args'                => array(
					'folder'   => array( 'description' => 'ID, ścieżka („Produkty/shav 2/Slidery”) albo „none” = bez katalogu. Z podfolderami.' ),
					'tag'      => array( 'description' => 'ID albo nazwa tagu/promocji.' ),
					'promo'    => array( 'description' => 'Alias dla tag (ID albo nazwa promocji).' ),
					'search'   => array( 'type' => 'string' ),
					'orderby'  => array(
						'type'    => 'string',
						'enum'    => array( 'date', 'title', 'size' ),
						'default' => 'date',
					),
					'order'    => array(
						'type'    => 'string',
						'enum'    => array( 'asc', 'desc' ),
						'default' => 'desc',
					),
					'per_page' => array(
						'type'    => 'integer',
						'default' => 50,
						'minimum' => 1,
						'maximum' => 200,
					),
					'page'     => array(
						'type'    => 'integer',
						'default' => 1,
						'minimum' => 1,
					),
				),
			)
		);

		register_rest_route(
			self::NS,
			'/media/move',
			array(
				'methods'             => 'POST',
				'callback'            => array( __CLASS__, 'post_move' ),
				'permission_callback' => $read,
				'args'                => array(
					'ids'    => $ids,
					'folder' => array(
						'required'    => true,
						'description' => 'ID, ścieżka albo 0 / „none” = bez katalogu.',
					),
					'mode'   => array(
						'default'     => 'move',
						'enum'        => array( 'move', 'add', 'remove' ),
						'description' => 'move = przenieś (tylko ten katalog), add = dodaj do katalogu (dotychczasowe zostają), remove = wyjmij z katalogu.',
					),
				),
			)
		);

		register_rest_route(
			self::NS,
			'/media/tag',
			array(
				'methods'             => 'POST',
				'callback'            => array( __CLASS__, 'post_tag' ),
				'permission_callback' => $read,
				'args'                => array(
					'ids'    => $ids,
					'tag'    => array(
						'required'    => true,
						'description' => 'ID albo nazwa.',
					),
					'mode'   => array(
						'type'    => 'string',
						'enum'    => array( 'add', 'remove' ),
						'default' => 'add',
					),
					'create' => array(
						'type'        => 'boolean',
						'default'     => true,
						'description' => 'Przy „add”: utwórz tag, jeśli nie istnieje.',
					),
					'promo'  => array(
						'type'        => 'boolean',
						'default'     => false,
						'description' => 'Traktuj jako promocję (utwórz / oznacz jako promocję).',
					),
				),
			)
		);

		register_rest_route(
			self::NS,
			'/media/promo',
			array(
				'methods'             => 'POST',
				'callback'            => array( __CLASS__, 'post_promo_media' ),
				'permission_callback' => $read,
				'args'                => array(
					'ids'    => $ids,
					'promo'  => array(
						'required'    => true,
						'description' => 'ID albo nazwa promocji – nieistniejąca zostanie utworzona.',
					),
					'mode'   => array(
						'type'    => 'string',
						'enum'    => array( 'add', 'remove' ),
						'default' => 'add',
					),
				),
			)
		);

		register_rest_route(
			self::NS,
			'/promotions',
			array(
				array(
					'methods'             => 'GET',
					'callback'            => array( __CLASS__, 'get_promotions' ),
					'permission_callback' => $read,
				),
				array(
					'methods'             => 'POST',
					'callback'            => array( __CLASS__, 'post_promotion' ),
					'permission_callback' => $read,
					'args'                => array(
						'name' => array(
							'type'     => 'string',
							'required' => true,
						),
					),
				),
			)
		);

		register_rest_route(
			self::NS,
			'/promotions/(?P<id>\d+)/media',
			array(
				'methods'             => 'GET',
				'callback'            => array( __CLASS__, 'get_promotion_media' ),
				'permission_callback' => $read,
			)
		);

		register_rest_route(
			self::NS,
			'/tags',
			array(
				'methods'             => 'POST',
				'callback'            => array( __CLASS__, 'post_tag_create' ),
				'permission_callback' => $read,
				'args'                => array(
					'name'  => array(
						'type'     => 'string',
						'required' => true,
					),
					'promo' => array(
						'type'    => 'boolean',
						'default' => false,
					),
				),
			)
		);

		register_rest_route(
			self::NS,
			'/tags/(?P<id>\d+)',
			array(
				'methods'             => 'POST',
				'callback'            => array( __CLASS__, 'post_tag_update' ),
				'permission_callback' => $read, // zmiana nazwy dodatkowo wymaga manage – sprawdzane w środku
				'args'                => array(
					'name'  => array( 'type' => 'string' ),
					'promo' => array( 'type' => 'boolean' ),
				),
			)
		);

		register_rest_route(
			self::NS,
			'/folders',
			array(
				'methods'             => 'POST',
				'callback'            => array( __CLASS__, 'post_folder' ),
				'permission_callback' => $manage,
				'args'                => array(
					'name'   => array(
						'type'     => 'string',
						'required' => true,
					),
					'parent' => array(
						'default'     => 0,
						'description' => 'ID albo ścieżka; 0 = główny poziom. W „Produkty” podfoldery produktu tworzą się same.',
					),
				),
			)
		);
	}

	/* --- uprawnienia ------------------------------------------------------- */

	public static function can_upload() {
		return current_user_can( 'upload_files' ) ? true : self::denied();
	}

	public static function can_manage() {
		return current_user_can( Blendy_Media_Folders::manage_cap() ) ? true : self::denied();
	}

	private static function denied() {
		return new WP_Error(
			'rest_forbidden',
			__( 'Brak uprawnień. Użyj hasła aplikacji użytkownika, który może zarządzać mediami.', 'blendy-media-gallery-pro' ),
			array( 'status' => is_user_logged_in() ? 403 : 401 )
		);
	}

	/* --- rozpoznawanie folderów i tagów ------------------------------------ */

	/** @return int|null|WP_Error 0 = bez katalogu, null = nie podano. */
	private static function resolve_folder( $value, $allow_none = true ) {
		if ( null === $value || '' === $value ) {
			return null;
		}
		if ( $allow_none && ( 'none' === $value || '0' === (string) $value ) ) {
			return 0;
		}
		if ( is_numeric( $value ) ) {
			$id = absint( $value );
			return term_exists( $id, Blendy_Media_Folders::FOLDER ) ? $id : self::not_found( 'Katalog', $value );
		}
		$parent = 0;
		foreach ( preg_split( '~\s*(?:/|›|>)\s*~u', trim( (string) $value ) ) as $part ) {
			if ( '' === $part ) {
				continue;
			}
			$found = 0;
			foreach ( Blendy_Media_Folders::children_of( $parent ) as $t ) {
				if ( 0 === strcasecmp( Blendy_Media_Folders::decode( $t->name ), $part ) || mb_strtolower( Blendy_Media_Folders::decode( $t->name ) ) === mb_strtolower( $part ) ) {
					$found = (int) $t->term_id;
					break;
				}
			}
			if ( ! $found ) {
				return self::not_found( 'Katalog', $value );
			}
			$parent = $found;
		}
		return $parent ? $parent : self::not_found( 'Katalog', $value );
	}

	/** @return WP_Term|null */
	private static function find_tag( $value ) {
		if ( is_numeric( $value ) ) {
			$t = get_term( absint( $value ), Blendy_Media_Folders::TAG );
			return ( $t && ! is_wp_error( $t ) ) ? $t : null;
		}
		$name = mb_strtolower( trim( (string) $value ) );
		foreach ( get_terms(
			array(
				'taxonomy'   => Blendy_Media_Folders::TAG,
				'hide_empty' => false,
			)
		) as $t ) {
			if ( mb_strtolower( Blendy_Media_Folders::decode( $t->name ) ) === $name ) {
				return $t;
			}
		}
		return null;
	}

	/**
	 * Tag/promocja z ID albo nazwy; opcjonalnie tworzy brakujący i oznacza jako promocję.
	 *
	 * @return int|WP_Error
	 */
	private static function resolve_tag( $value, $create, $promo ) {
		$t = self::find_tag( $value );
		if ( $t ) {
			if ( $promo ) {
				update_term_meta( $t->term_id, Blendy_Media_Folders::CAMPAIGN, 1 );
			}
			return (int) $t->term_id;
		}
		if ( ! $create || is_numeric( $value ) ) {
			return self::not_found( $promo ? 'Promocja' : 'Tag', $value );
		}
		return Blendy_Media_Folders::create_tag( $value, $promo );
	}

	private static function not_found( $what, $value ) {
		return new WP_Error( 'bmgp_not_found', sprintf( '%s „%s” nie istnieje.', $what, $value ), array( 'status' => 404 ) );
	}

	private static function folder_path( $id ) {
		$names = array();
		for ( $t = $id ? get_term( $id, Blendy_Media_Folders::FOLDER ) : null; $t && ! is_wp_error( $t ); $t = $t->parent ? get_term( $t->parent, Blendy_Media_Folders::FOLDER ) : null ) {
			array_unshift( $names, Blendy_Media_Folders::decode( $t->name ) );
		}
		return implode( '/', $names );
	}

	/* --- formatowanie ------------------------------------------------------- */

	private static function tag_out( $t, $post_map = array() ) {
		$id  = (int) $t->term_id;
		$out = array(
			'id'    => $id,
			'name'  => Blendy_Media_Folders::decode( $t->name ),
			'count' => (int) $t->count,
			'promo' => (bool) get_term_meta( $id, Blendy_Media_Folders::CAMPAIGN, true ),
		);
		if ( $out['promo'] ) {
			$out['post_id'] = isset( $post_map[ $id ] ) ? $post_map[ $id ] : null; // wpis promocji, z którego powstała
		}
		return $out;
	}

	/** term_id promocji → ID wpisu promocji (jeśli powstała z wpisu). */
	private static function promo_posts() {
		global $wpdb;
		$map = array();
		foreach ( $wpdb->get_results( $wpdb->prepare( "SELECT post_id, meta_value FROM {$wpdb->postmeta} WHERE meta_key = %s", Blendy_Media_Folders::POST_TAG ) ) as $r ) {
			$map[ (int) $r->meta_value ] = (int) $r->post_id;
		}
		return $map;
	}

	/**
	 * Element listy mediów. Wołać po prime_media() – wtedy termy, meta i promocje są z cache
	 * (bez osobnych zapytań na każdy plik).
	 */
	private static function media_out( $id ) {
		$meta   = wp_get_attachment_metadata( $id );
		$file   = get_attached_file( $id );
		$folder = Blendy_Media_Folders::terms_of( $id, Blendy_Media_Folders::FOLDER );
		$promos = self::$promo_set;
		$tags   = array();
		foreach ( Blendy_Media_Folders::terms_of( $id, Blendy_Media_Folders::TAG ) as $t ) {
			$tags[] = array(
				'id'    => (int) $t->term_id,
				'name'  => Blendy_Media_Folders::decode( $t->name ),
				'promo' => isset( $promos[ (int) $t->term_id ] ),
			);
		}
		return array(
			'id'       => (int) $id,
			'title'    => get_the_title( $id ),
			'filename' => $file ? wp_basename( $file ) : '',
			'url'      => wp_get_attachment_url( $id ),
			'mime'     => get_post_mime_type( $id ),
			'width'    => isset( $meta['width'] ) ? (int) $meta['width'] : null,
			'height'   => isset( $meta['height'] ) ? (int) $meta['height'] : null,
			'filesize' => (int) get_post_meta( $id, Blendy_Media_Folders::SIZE_META, true ),
			'alt'      => (string) get_post_meta( $id, '_wp_attachment_image_alt', true ),
			'date'     => get_post_field( 'post_date', $id ),
			'folder'   => $folder ? array(
				'id'   => (int) $folder[0]->term_id,
				'path' => self::folder_path( (int) $folder[0]->term_id ),
			) : null,
			// Plik może leżeć w kilku katalogach – `folder` to pierwszy z nich (zgodność wstecz).
			'folders'  => array_map(
				static function ( $t ) {
					return array(
						'id'   => (int) $t->term_id,
						'path' => self::folder_path( (int) $t->term_id ),
					);
				},
				$folder
			),
			'tags'     => $tags,
		);
	}

	/** @var array<int,true> ID promocji – ustawiane w prime_media(). */
	private static $promo_set = array();

	/** Jedno hurtowe wczytanie postów, meta i termów dla listy plików + zbiór promocji. */
	private static function prime_media( array $ids ) {
		if ( $ids ) {
			_prime_post_caches( $ids, true, true );
		}
		self::$promo_set = array_fill_keys( Blendy_Media_Folders::campaign_ids(), true );
		// Ścieżki folderów: wszystkie foldery jednym zapytaniem (get_term dalej z cache).
		get_terms(
			array(
				'taxonomy'   => Blendy_Media_Folders::FOLDER,
				'hide_empty' => false,
			)
		);
	}

	private static function ids_param( WP_REST_Request $req ) {
		return array_values( array_filter( array_map( 'absint', (array) $req['ids'] ) ) );
	}

	/* --- endpointy ---------------------------------------------------------- */

	/** Drzewo folderów (ze ścieżkami), tagi, promocje i liczniki. */
	public static function get_state() {
		$state = Blendy_Media_Folders::state();
		foreach ( $state['folders'] as &$f ) {
			$f['path'] = self::folder_path( $f['id'] );
			unset( $f['icon'] );
		}
		unset( $f );
		$posts = self::promo_posts();
		foreach ( $state['tags'] as &$t ) {
			$t['promo'] = $t['campaign'];
			unset( $t['campaign'] );
			if ( $t['promo'] ) {
				$t['post_id'] = isset( $posts[ $t['id'] ] ) ? $posts[ $t['id'] ] : null;
			}
		}
		unset( $t );
		return rest_ensure_response( $state );
	}

	public static function get_media( WP_REST_Request $req ) {
		$q = array(
			'post_type'      => 'attachment',
			'post_status'    => 'inherit',
			'posts_per_page' => (int) $req['per_page'],
			'paged'          => (int) $req['page'],
			'fields'         => 'ids',
			'order'          => strtoupper( $req['order'] ),
			'orderby'        => 'title' === $req['orderby'] ? 'title' : 'date',
		);
		if ( 'size' === $req['orderby'] ) {
			$q['meta_key'] = Blendy_Media_Folders::SIZE_META; // phpcs:ignore WordPress.DB.SlowDBQuery
			$q['orderby']  = 'meta_value_num';
		}
		if ( $req['search'] ) {
			$q['s']           = $req['search'];
			$q['bmgp_search'] = true; // szukaj też po nazwie tagu/promocji, folderu i produktu – jak w panelu
		}

		$tax    = array();
		$folder = self::resolve_folder( $req['folder'] );
		if ( is_wp_error( $folder ) ) {
			return $folder;
		}
		if ( null !== $folder ) {
			$tax[] = Blendy_Media_Folders::folder_clause( 0 === $folder ? 'none' : $folder ); // ta sama logika co w panelu
		}
		$tag_in = $req['promo'] ? $req['promo'] : $req['tag'];
		if ( $tag_in ) {
			$t = self::find_tag( $tag_in );
			if ( ! $t ) {
				return self::not_found( 'Tag', $tag_in );
			}
			$tax[] = array(
				'taxonomy' => Blendy_Media_Folders::TAG,
				'terms'    => (int) $t->term_id,
			);
		}
		if ( $tax ) {
			$q['tax_query'] = $tax; // phpcs:ignore WordPress.DB.SlowDBQuery
		}

		$query = new WP_Query( $q );
		self::prime_media( $query->posts );
		return rest_ensure_response(
			array(
				'total' => (int) $query->found_posts,
				'pages' => (int) $query->max_num_pages,
				'page'  => (int) $req['page'],
				'items' => array_map( array( __CLASS__, 'media_out' ), $query->posts ),
			)
		);
	}

	public static function post_move( WP_REST_Request $req ) {
		$folder = self::resolve_folder( $req['folder'] );
		if ( is_wp_error( $folder ) ) {
			return $folder;
		}
		$ids  = self::ids_param( $req );
		$mode = in_array( $req['mode'], array( 'add', 'remove' ), true ) ? $req['mode'] : 'move';
		if ( ! $folder && 'move' !== $mode ) {
			return new WP_Error( 'bmgp_folder', 'Dla add/remove podaj katalog.', array( 'status' => 400 ) );
		}
		$moved = Blendy_Media_Folders::move_files( $ids, (int) $folder, $mode );
		return rest_ensure_response(
			array(
				'moved'   => $moved,
				'mode'    => $mode,
				'skipped' => array_values( array_diff( $ids, $moved ) ), // nie załącznik albo brak uprawnień
				'folder'  => $folder ? array(
					'id'   => $folder,
					'path' => self::folder_path( $folder ),
				) : null,
			)
		);
	}

	public static function post_tag( WP_REST_Request $req ) {
		$remove = 'remove' === $req['mode'];
		$tag    = self::resolve_tag( $req['tag'], ! $remove && $req['create'], (bool) $req['promo'] );
		return is_wp_error( $tag ) ? $tag : self::tag_result( self::ids_param( $req ), $tag, $remove );
	}

	/** Najprostsza ścieżka dla AI: „dodaj te pliki do promocji X” (X powstanie, jeśli go nie ma). */
	public static function post_promo_media( WP_REST_Request $req ) {
		$remove = 'remove' === $req['mode'];
		$tag    = self::resolve_tag( $req['promo'], ! $remove, ! $remove );
		return is_wp_error( $tag ) ? $tag : self::tag_result( self::ids_param( $req ), $tag, $remove );
	}

	private static function tag_result( array $ids, $tag, $remove ) {
		$done = Blendy_Media_Folders::tag_files( $ids, $tag, $remove );
		return rest_ensure_response(
			array(
				'tag'     => self::tag_out( get_term( $tag, Blendy_Media_Folders::TAG ), self::promo_posts() ),
				'mode'    => $remove ? 'remove' : 'add',
				'changed' => array_map( 'intval', array_keys( $done ) ),
				'skipped' => array_values( array_diff( $ids, array_keys( $done ) ) ),
			)
		);
	}

	/** Promocje: najnowsze pierwsze (jak w panelu), z liczbą plików i wpisem promocji. */
	public static function get_promotions() {
		$posts = self::promo_posts();
		$out   = array();
		foreach ( get_terms(
			array(
				'taxonomy'   => Blendy_Media_Folders::TAG,
				'hide_empty' => false,
				'orderby'    => 'term_id',
				'order'      => 'DESC',
				'meta_key'   => Blendy_Media_Folders::CAMPAIGN, // phpcs:ignore WordPress.DB.SlowDBQuery
			)
		) as $t ) {
			$out[] = self::tag_out( $t, $posts );
		}
		return rest_ensure_response( $out );
	}

	public static function post_promotion( WP_REST_Request $req ) {
		$id = Blendy_Media_Folders::create_tag( $req['name'], true );
		return is_wp_error( $id ) ? $id : rest_ensure_response( self::tag_out( get_term( $id, Blendy_Media_Folders::TAG ), self::promo_posts() ) );
	}

	public static function get_promotion_media( WP_REST_Request $req ) {
		$t = get_term( (int) $req['id'], Blendy_Media_Folders::TAG );
		if ( ! $t || is_wp_error( $t ) ) {
			return self::not_found( 'Promocja', $req['id'] );
		}
		$req->set_param( 'tag', (int) $t->term_id );
		foreach ( array(
			'per_page' => 200,
			'page'     => 1,
			'orderby'  => 'date',
			'order'    => 'desc',
		) as $k => $v ) {
			if ( null === $req->get_param( $k ) ) {
				$req->set_param( $k, $v );
			}
		}
		return self::get_media( $req );
	}

	public static function post_tag_create( WP_REST_Request $req ) {
		$id = Blendy_Media_Folders::create_tag( $req['name'], (bool) $req['promo'] );
		return is_wp_error( $id ) ? $id : rest_ensure_response( self::tag_out( get_term( $id, Blendy_Media_Folders::TAG ), self::promo_posts() ) );
	}

	/** Zmiana nazwy (manage_categories) i/lub przełączenie promocja ↔ zwykły tag. */
	public static function post_tag_update( WP_REST_Request $req ) {
		$t = get_term( (int) $req['id'], Blendy_Media_Folders::TAG );
		if ( ! $t || is_wp_error( $t ) ) {
			return self::not_found( 'Tag', $req['id'] );
		}
		if ( null !== $req['name'] ) {
			if ( ! current_user_can( Blendy_Media_Folders::manage_cap() ) ) {
				return self::denied();
			}
			$res = wp_update_term( $t->term_id, Blendy_Media_Folders::TAG, array( 'name' => sanitize_text_field( $req['name'] ) ) );
			if ( is_wp_error( $res ) ) {
				return $res;
			}
		}
		if ( null !== $req['promo'] ) {
			if ( $req['promo'] ) {
				update_term_meta( $t->term_id, Blendy_Media_Folders::CAMPAIGN, 1 );
			} else {
				delete_term_meta( $t->term_id, Blendy_Media_Folders::CAMPAIGN );
			}
		}
		return rest_ensure_response( self::tag_out( get_term( $t->term_id, Blendy_Media_Folders::TAG ), self::promo_posts() ) );
	}

	public static function post_folder( WP_REST_Request $req ) {
		$parent = self::resolve_folder( $req['parent'] );
		if ( is_wp_error( $parent ) ) {
			return $parent;
		}
		$res = Blendy_Media_Folders::create_folder( $req['name'], (int) $parent );
		if ( is_wp_error( $res ) ) {
			return $res;
		}
		return rest_ensure_response(
			array(
				'id'       => $res['id'],
				'path'     => self::folder_path( $res['id'] ),
				'products' => $res['products'], // pasujące produkty WooCommerce (dla folderu w „Produkty”)
			)
		);
	}
}

/**
 * Backward-compatible Owlbear Rodeo metadata keys, broadcast channels,
 * and popover/modal identifiers (`com.compcon.activemode.*`).
 *
 * Preserving these exact keys allows existing Owlbear scenes with linked tokens,
 * trackers, status markers, movement records, and synced sheets to keep working seamlessly.
 */

export const EXTENSION_ID = 'com.compcon.activemode'

/** Token → Sheet link metadata key on OBR scene items. */
export const COMPCON_METADATA_KEY = 'com.compcon.activemode'

/** Compact numeric combat stats summary on token metadata. */
export const TOKEN_TRACKER_SUMMARY_KEY = 'com.compcon.activemode/trackers'
export const TOKEN_TRACKER_SUMMARY_VERSION = 1

/** Room-level token tracker config (visibility policy + visual options). */
export const TOKEN_TRACKER_ROOM_CONFIG_KEY = 'com.compcon.activemode/token_trackers'

/** Marks local canvas items created by the token tracker renderer. */
export const TOKEN_TRACKER_ITEM_METADATA_KEY = 'com.compcon.token_tracker'
export const TOKEN_TRACKER_ITEM_SLOT_KEY = 'com.compcon.token_tracker/slot'

/** Legacy Lite metadata tag (cleaned up automatically on refresh). */
export const TOKEN_TRACKER_ATTACHMENT_KEY = 'com.compcon.activemode/tracker_item'

/** Token status conditions metadata keys (native + legacy compatible). */
export const TOKEN_STATUS_METADATA_KEY = 'com.compcon.status_markers/active'
export const LEGACY_TOKEN_STATUS_METADATA_KEY = 'com.lancer.status_markers/active'
export const TOKEN_STATUSES_KEY = 'com.compcon.activemode/statuses'

/** Room-level status icon visual config keys. */
export const ROOM_STATUS_ICONS_KEY = 'com.compcon.activemode/status_icons'
export const LEGACY_ROOM_STATUS_ICONS_KEY = 'com.lancer.status_markers/custom_icons'

/** Status marker attachment metadata keys. */
export const STATUS_MARKER_METADATA_KEY = 'com.compcon.status_marker'
export const STATUS_MARKER_ID_KEY = 'com.compcon.status_id'
export const STATUS_MARKER_PARENT_KEY = 'com.compcon.parent_token'
export const STATUS_MARKER_LABEL_KEY = 'com.compcon.status_label'
export const LEGACY_STATUS_MARKER_METADATA_KEY = 'com.lancer.status_markers/is_marker'
export const LEGACY_STATUS_MARKER_ID_KEY = 'com.lancer.status_markers/status_id'

/** Scene metadata keys (25 MB budget, single writer = GM). */
export const SCENE_SYNC_STATE_KEY = 'com.compcon.activemode/sync_state_v1'
export const SCENE_TABLE_CHAT_KEY = 'com.compcon.activemode/table_chat_v1'

/** OBR Broadcast channels. */
export const CHANNEL_TABLE_SYNC = 'com.compcon.activemode.table_sync'
export const CHANNEL_TABLE_CHAT = 'com.compcon.activemode.table_chat'
export const CHANNEL_SHEET_REQUEST = 'com.compcon.activemode.sheet_request'
export const CHANNEL_DICE_3D = 'com.compcon.activemode.dice3d'

/** OBR Popover & Modal IDs. */
export const SHEET_POPOVER_ID = 'com.compcon.activemode.floating'
export const DRAG_OVERLAY_POPOVER_ID = 'com.compcon.activemode.drag_overlay'
export const DICE_3D_POPOVER_ID = 'com.compcon.activemode.dice3d_tray'
export const MODAL_ID = 'com.compcon.activemode.modal'

/** Context menu IDs (compatible with Lancer-Owlbear-Extension). */
export const MENU_OPEN_SHEET_ID = 'compcon-open-sheet'
export const MENU_BIND_TOKEN_ID = 'compcon-bind-token'
export const MENU_TOKEN_STATUS_ID = 'compcon-token-status'
export const MENU_LINK_TRACKER_ID = 'compcon-link-to-tracker'

/** Same-origin BroadcastChannel names for cross-iframe IPC. */
export const LOCAL_IPC_CHANNEL = 'lancer_lite_ipc_v1'

/** Storage keys shared across extension iframes (same origin). */
export const STORAGE_KEY_WINDOW_POS = 'lancer_lite_sheet_pos_v1'
export const STORAGE_KEY_WINDOW_MINIMIZED = 'cc_sheet_window_minimized'
export const STORAGE_KEY_WINDOW_HIDDEN = 'lancer_lite_sheet_hidden_v1'
export const STORAGE_KEY_UNREAD_CHAT = 'lancer_lite_unread_chat_v1'
export const STORAGE_KEY_ACTIVE_ROUTE = 'lancer_lite_active_route_v1'
export const STORAGE_KEY_TOKEN_TRACKER_PREFS = 'lancer_lite_token_tracker_prefs_v1'

/** Compatible token sheet binding stored under COMPCON_METADATA_KEY. */
export interface TokenSheetBinding {
  sheetType: 'pilot' | 'npc'
  sheetId: string
  name?: string
  mechId?: string
  combatantId?: string
  side?: 'ally' | 'enemy' | 'neutral'
  size?: number
  statuses?: string[]
}

/** Compatible compact tracker summary stored under TOKEN_TRACKER_SUMMARY_KEY. */
export interface TokenTrackerSummary {
  v: typeof TOKEN_TRACKER_SUMMARY_VERSION
  pv: [number, number]
  ov: number
  heat: [number, number]
  sp: [number, number]
  st: [number, number]
  ss: [number, number]
  w: string
  t: number
}

/**
 * Tabler Icons 3.53 kebab-case names (docs.tabler.io / @tabler/icons-angular).
 * Underscore Material ligatures and retired Tabler ids map onto current names.
 * Unmapped names fall through as kebab-case for official lookup, then bespoke SVG.
 */
export const ICON_ALIASES: Record<string, string> = {
  store: 'building-store',
  storefront: 'building-store',
  'fast-forward': 'player-skip-forward',
  layers: 'stack',
  hub: 'network',
  dns: 'server',
  chat: 'message',
  security: 'shield-lock',
  insights: 'chart-dots',
  neurology: 'brain',
  psychology: 'brain',
  alt_route: 'route-2',
  fact_check: 'clipboard-check',
  rate_review: 'message-report',
  cloud_done: 'cloud-check',
  verified_user: 'shield-check',
  notifications: 'bell',
  notifications_active: 'bell-ringing',
  notifications_paused: 'bell-off',
  notification_important: 'bell-ringing',
  done: 'check',
  schedule: 'clock',
  assignment: 'clipboard-list',
  update: 'refresh',
  info: 'info-circle',
  description: 'file-text',
  table_chart: 'table',
  table_view: 'table',
  table_rows: 'table-row',
  slides: 'presentation',
  lock_open: 'lock-open',
  save: 'device-floppy',
  calculate: 'calculator',
  local_fire_department: 'flame',
  auto_awesome: 'sparkles',
  token: 'key',
  tune: 'adjustments',
  how_to_vote: 'checkbox',
  speed: 'gauge',
  shopping_cart: 'shopping-cart',
  play_arrow: 'player-play',
  play_circle: 'player-play',
  play_circle_outline: 'player-play',
  pause_circle: 'player-pause',
  memory: 'cpu',
  check_circle: 'circle-check',
  cloud_queue: 'cloud',
  cloud_sync: 'cloud-cog',
  cloud_upload: 'cloud-upload',
  search: 'search',
  search_off: 'search-off',
  add_circle: 'circle-plus',
  add: 'plus',
  close: 'x',
  cancel: 'circle-x',
  person: 'user',
  groups: 'users',
  delete: 'trash',
  delete_outline: 'trash',
  folder_off: 'folder-off',
  folder_open: 'folder-open',
  folder_special: 'folder-star',
  folder_zip: 'file-zip',
  volume_up: 'volume',
  volume_off: 'volume-off',
  storage: 'database',
  dataset: 'stack-2',
  waves: 'wave-sine',
  sync: 'refresh',
  dashboard: 'layout-dashboard',
  view_column: 'columns',
  view_list: 'list',
  account_tree: 'binary-tree',
  content_copy: 'copy',
  smart_toy: 'robot',
  verified: 'rosette-discount-check',
  gpp_bad: 'shield-x',
  label: 'tag',
  upload_file: 'file-upload',
  mark_email_read: 'mail-opened',
  email: 'mail',
  sms: 'message-dots',
  error: 'alert-circle',
  note_add: 'file-plus',
  data_object: 'json',
  insert_drive_file: 'file',
  south: 'arrow-down',
  chevron_left: 'chevron-left',
  chevron_right: 'chevron-right',
  keyboard_arrow_down: 'chevron-down',
  fullscreen_exit: 'arrows-minimize',
  fullscreen: 'arrows-maximize',
  grid_view: 'layout-grid',
  work: 'briefcase',
  extension: 'puzzle',
  visibility: 'eye',
  launch: 'external-link',
  receipt_long: 'receipt',
  admin_panel_settings: 'shield-cog',
  health_and_safety: 'heartbeat',
  fingerprint: 'fingerprint',
};

export function resolveTablerIconName(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return 'apps';
  const aliased = ICON_ALIASES[trimmed];
  if (aliased) return aliased;
  const kebab = trimmed.replace(/_/g, '-');
  return ICON_ALIASES[kebab] ?? kebab;
}

export type SigilTone = 'system' | 'success' | 'warning' | 'iridescent';

const TONE_SUCCESS = new Set([
  'check',
  'circle-check',
  'clipboard-check',
  'file-check',
  'shield-check',
  'sparkles',
  'player-play',
  'download',
  'star',
  'star-filled',
  'rosette-discount-check',
]);

const TONE_WARNING = new Set([
  'alert-triangle',
  'alert-circle',
  'trash',
  'x',
  'circle-x',
  'bug',
  'lock',
  'shield-x',
  'flame',
]);

const TONE_IRIDESCENT = new Set([
  'robot',
  'network',
  'message',
  'send',
  'rocket',
  'plug',
  'activity',
  'bolt',
  'git-branch',
  'building-store',
  'store',
  'brain',
  'route-2',
]);

export function sigilToneFor(name: string): SigilTone {
  const glyph = resolveTablerIconName(name);
  if (TONE_SUCCESS.has(glyph)) return 'success';
  if (TONE_WARNING.has(glyph)) return 'warning';
  if (TONE_IRIDESCENT.has(glyph)) return 'iridescent';
  return 'system';
}

declare class TextEncoder {
  encode(input?: string): Uint8Array;
}

declare class TextDecoder {
  decode(input?: Uint8Array): string;
}

declare module "gi://GLib" {
  namespace GLib {
    export const PRIORITY_DEFAULT: number;
    export const SOURCE_CONTINUE: boolean;
    export const SOURCE_REMOVE: boolean;
    export function timeout_add(priority: number, intervalMs: number, cb: () => boolean): number;
    export const Source: { remove(id: number): boolean };
    export function get_tmp_dir(): string;
    export function get_user_cache_dir(): string;
    export function mkdir_with_parents(pathname: string, mode: number): number;
    export function unlink(filename: string): number;
    export function markup_escape_text(text: string, length: number): string;
    export function file_set_contents(filename: string, contents: Uint8Array): boolean;
    export const ChecksumType: { SHA256: number };
    export class Checksum {
      static new(type: number): Checksum;
      update(data: Uint8Array): void;
      get_string(): string;
    }
    export interface Bytes {
      get_size(): number;
      toArray(): Uint8Array;
    }
  }
  export default GLib;
}

declare module "gi://Soup?version=3.0" {
  namespace Soup {
    export interface MessageHeaders {
      append(name: string, value: string): void;
      get_content_length(): number;
    }
    export class Message {
      static new(method: string, uri: string): Message;
      readonly request_headers: MessageHeaders;
      readonly response_headers: MessageHeaders;
      readonly status_code: number;
    }
    export class Session {
      constructor();
      send_async(
        msg: Message,
        ioPriority: number,
        cancellable: import("gi://Gio").default.Cancellable | null,
        cb: (source: Session, res: unknown) => void,
      ): void;
      send_finish(res: unknown): import("gi://Gio").default.InputStream;
      send_and_read_async(
        msg: Message,
        ioPriority: number,
        cancellable: import("gi://Gio").default.Cancellable | null,
        cb: (source: Session, res: unknown) => void,
      ): void;
      send_and_read_finish(res: unknown): import("gi://GLib").default.Bytes;
    }
  }
  export default Soup;
}

declare module "gi://Gio" {
  namespace Gio {
    export class Cancellable {
      constructor();
      cancel(): void;
      is_cancelled(): boolean;
    }
    export interface InputStream {
      read_bytes_async(
        count: number,
        ioPriority: number,
        cancellable: Cancellable | null,
        cb: (source: InputStream, res: unknown) => void,
      ): void;
      read_bytes_finish(res: unknown): import("gi://GLib").default.Bytes;
      close(cancellable: Cancellable | null): boolean;
    }
    export interface OutputStream {
      write_bytes_async(
        bytes: import("gi://GLib").default.Bytes,
        ioPriority: number,
        cancellable: Cancellable | null,
        cb: (source: OutputStream, res: unknown) => void,
      ): void;
      write_bytes_finish(res: unknown): number;
      close(cancellable: Cancellable | null): boolean;
    }
    export const SubprocessFlags: { NONE: number; STDERR_PIPE: number; STDOUT_PIPE: number };
    export class Subprocess {
      static new(argv: string[], flags: number): Subprocess;
      wait_check_async(
        cancellable: Cancellable | null,
        cb: (source: Subprocess, res: unknown) => void,
      ): void;
      wait_check_finish(res: unknown): boolean;
      communicate_utf8_async(
        stdinBuf: string | null,
        cancellable: Cancellable | null,
        cb: (source: Subprocess, res: unknown) => void,
      ): void;
      communicate_utf8_finish(res: unknown): [boolean, string | null, string | null];
      get_successful(): boolean;
    }
    export interface GioSettings {
      get_string(key: string): string;
      set_string(key: string, value: string): boolean;
      get_strv(key: string): string[];
      set_strv(key: string, value: string[]): boolean;
      connect(signal: string, cb: (...args: unknown[]) => void): number;
      disconnect(id: number): void;
    }
    export interface GioFile {
      get_path(): string | null;
      load_contents(cancellable: Cancellable | null): [boolean, Uint8Array, string];
      replace_contents(
        contents: Uint8Array,
        etag: string | null,
        makeBackup: boolean,
        flags: number,
        cancellable: Cancellable | null,
      ): [boolean, string];
      replace(
        etag: string | null,
        makeBackup: boolean,
        flags: number,
        cancellable: Cancellable | null,
      ): OutputStream;
    }
    export const FileCreateFlags: { PRIVATE: number; REPLACE_DESTINATION: number };
    export const File: { new_for_path(path: string): GioFile };
    export const AppInfo: {
      launch_default_for_uri(uri: string, context: null): boolean;
    };
    export class FileIcon {
      constructor(opts: { file: GioFile });
    }
    export class Settings {
      constructor(opts: { schema_id: string });
      get_string(key: string): string;
      set_string(key: string, value: string): boolean;
      get_strv(key: string): string[];
      set_strv(key: string, value: string[]): boolean;
      list_keys(): string[];
      connect(signal: string, cb: (...args: unknown[]) => void): number;
      disconnect(id: number): void;
    }
    export interface GioSettingsSchema {
      list_keys(): string[];
      has_key(key: string): boolean;
    }
    export const SettingsSchemaSource: {
      get_default(): {
        lookup(schemaId: string, recursive: boolean): GioSettingsSchema | null;
      } | null;
    };
  }
  export default Gio;
}

declare module "gi://Meta" {
  namespace Meta {
    export interface MetaRectangle {
      x: number;
      y: number;
      width: number;
      height: number;
    }
    export interface MetaWindow {
      get_id(): number;
      get_wm_class(): string | null;
      get_gtk_application_id(): string | null;
      get_title(): string | null;
      get_frame_rect(): MetaRectangle;
      get_window_type(): number;
      allows_move(): boolean;
      allows_resize(): boolean;
      get_maximized?(): number;
      is_maximized?(): boolean;
      maximized_horizontally?(): boolean;
      maximized_vertically?(): boolean;
      unmaximize(flags?: number): void;
      minimize(): void;
      unminimize(): void;
      activate(timestamp: number): void;
      minimized?: boolean;
      is_fullscreen?(): boolean;
      get_monitor?(): number;
      get_workspace?(): { index(): number } | null;
      change_workspace_by_index?(index: number, append: boolean): void;
      move_resize_frame(userOp: boolean, x: number, y: number, w: number, h: number): void;
      connect(signal: string, cb: (...args: unknown[]) => void): number;
      disconnect(id: number): void;
    }
    export const MaximizeFlags: { BOTH: number; HORIZONTAL: number; VERTICAL: number };
    export const WindowType: { NORMAL: number; DIALOG: number; UTILITY: number };
    export const KeyBindingFlags: { NONE: number; IGNORE_AUTOREPEAT: number };
    export const GrabOp: {
      NONE: number;
      MOVING: number;
      MOVING_UNCONSTRAINED?: number;
      RESIZING_NW: number;
      RESIZING_N: number;
      RESIZING_NE: number;
      RESIZING_E: number;
      RESIZING_SW: number;
      RESIZING_S: number;
      RESIZING_SE: number;
      RESIZING_W: number;
      KEYBOARD_MOVING: number;
      KEYBOARD_RESIZING_UNKNOWN: number;
    };
  }
  export default Meta;
}

declare module "gi://Shell" {
  namespace Shell {
    export const ActionMode: { NORMAL: number; ALL: number };
  }
  export default Shell;
}

declare module "gi://Clutter" {
  namespace Clutter {
    export interface ClutterEvent {
      get_coords(): [number, number];
      get_state(): number;
      get_key_symbol(): number;
      get_button(): number;
    }
    export const ModifierType: {
      SHIFT_MASK: number;
      CONTROL_MASK: number;
      MOD1_MASK: number;
      MOD4_MASK: number;
      SUPER_MASK: number;
    };
    export const ActorAlign: { START: number; CENTER: number; END: number; FILL: number };
    export const EVENT_STOP: boolean;
    export const EVENT_PROPAGATE: boolean;
    export const KEY_Escape: number;
    export const KEY_Return: number;
    export const KEY_KP_Enter: number;
    export const KEY_space: number;
    export const KEY_Tab: number;
    export const KEY_ISO_Left_Tab: number;
    export const KEY_Left: number;
    export const KEY_Right: number;
    export const KEY_Up: number;
    export const KEY_Down: number;
    export const KEY_Delete: number;
    export const KEY_BackSpace: number;
    export const KEY_z: number;
    export const KEY_Z: number;
    export const KEY_y: number;
    export const KEY_Y: number;
    export const keyval_to_unicode: ((keyval: number) => number) | undefined;
  }
  export default Clutter;
}

declare module "gi://St" {
  namespace St {
    export interface WidgetProps {
      style_class?: string;
      style?: string;
      x?: number;
      y?: number;
      width?: number;
      height?: number;
      reactive?: boolean;
      can_focus?: boolean;
      vertical?: boolean;
      text?: string;
      label?: string;
      icon_name?: string;
      gicon?: unknown;
      x_expand?: boolean;
      y_expand?: boolean;
      x_align?: number;
      y_align?: number;
    }
    export class Widget {
      constructor(props?: WidgetProps);
      style_class: string;
      x: number;
      y: number;
      width: number;
      height: number;
      visible: boolean;
      opacity: number;
      reactive: boolean;
      add_child(child: Widget): void;
      remove_all_children(): void;
      set_position(x: number, y: number): void;
      set_size(width: number, height: number): void;
      get_transformed_position(): [number, number];
      get_transformed_size(): [number, number];
      add_style_class_name(cls: string): void;
      remove_style_class_name(cls: string): void;
      connect(signal: string, cb: (...args: unknown[]) => unknown): number;
      disconnect(id: number): void;
      destroy(): void;
      show(): void;
      hide(): void;
    }
    export class BoxLayout extends Widget {}
    export class Label extends Widget {
      text: string;
    }
    export class Button extends Widget {
      label: string;
    }
    export class Entry extends Widget {
      constructor(props?: WidgetProps & { hint_text?: string });
      text: string;
      clutter_text: {
        connect(signal: string, cb: (...args: unknown[]) => unknown): number;
        get_text(): string;
        set_text(text: string): void;
      };
      grab_key_focus(): void;
      has_key_focus(): boolean;
    }
    export class Icon extends Widget {}
  }
  export default St;
}

declare module "gi://Gtk" {
  namespace Gtk {
    export const Align: { CENTER: number; START: number; END: number; FILL: number };
    export const Orientation: { HORIZONTAL: number; VERTICAL: number };
    export const AccessibleProperty: {
      LABEL: number;
      DESCRIPTION: number;
    };
    export const AccessibleAnnouncementPriority:
      | {
          LOW: number;
          MEDIUM: number;
          HIGH: number;
        }
      | undefined;
    export class StringList {
      static new(strings: string[]): StringList;
    }
    export class Adjustment {
      constructor(opts: {
        value: number;
        lower: number;
        upper: number;
        step_increment: number;
        page_increment?: number;
      });
    }
    export class Button {
      constructor(opts?: {
        label?: string;
        icon_name?: string;
        tooltip_text?: string;
        valign?: number;
        halign?: number;
        css_classes?: string[];
        sensitive?: boolean;
      });
      sensitive: boolean;
      visible: boolean;
      tooltip_text: string;
      connect(signal: string, cb: () => void): number;
      set_label(label: string): void;
      update_property(props: number[], values: unknown[]): void;
    }
    export class Box {
      constructor(opts?: {
        orientation?: number;
        spacing?: number;
        margin_top?: number;
        margin_bottom?: number;
        margin_start?: number;
        margin_end?: number;
      });
      append(child: unknown): void;
    }
    export class Label {
      constructor(opts?: {
        label?: string;
        xalign?: number;
        wrap?: boolean;
        css_classes?: string[];
      });
      label: string;
      set_label(text: string): void;
    }
    export class ProgressBar {
      constructor(opts?: { hexpand?: boolean; show_text?: boolean });
      fraction: number;
      pulse(): void;
      update_property(props: number[], values: unknown[]): void;
    }
    export class EventControllerKey {
      constructor();
      connect(
        signal: "key-pressed",
        cb: (controller: EventControllerKey, keyval: number, keycode: number, state: number) => boolean,
      ): number;
    }
    export class Window {
      constructor(opts?: {
        title?: string;
        transient_for?: unknown;
        modal?: boolean;
        resizable?: boolean;
        deletable?: boolean;
        default_width?: number;
        child?: unknown;
      });
      present(): void;
      close(): void;
      destroy(): void;
      add_controller(controller: unknown): void;
      connect(signal: string, cb: (...args: unknown[]) => unknown): number;
      announce?(message: string, priority: number): void;
    }
    export interface CairoContext {
      setSourceRGBA(r: number, g: number, b: number, a: number): void;
      setLineWidth(width: number): void;
      rectangle(x: number, y: number, width: number, height: number): void;
      fill(): void;
      stroke(): void;
      fillPreserve(): void;
      newSubPath(): void;
      arc(xc: number, yc: number, radius: number, angle1: number, angle2: number): void;
      closePath(): void;
    }
    export class DrawingArea {
      constructor(opts?: { content_height?: number; hexpand?: boolean });
      set_draw_func(
        fn: (area: DrawingArea, cr: CairoContext, width: number, height: number) => void,
      ): void;
      queue_draw(): void;
    }
    export class Image {
      static new_from_file(filename: string): Image;
      static new_from_icon_name(iconName: string): Image;
      pixel_size: number;
      visible: boolean;
      tooltip_text: string;
      add_css_class(cls: string): void;
    }
    export class AlertDialog {
      constructor(opts?: {
        message?: string;
        detail?: string;
        buttons?: string[];
        cancel_button?: number;
        default_button?: number;
        modal?: boolean;
      });
      choose(
        parent: unknown,
        cancellable: null,
        cb: (source: unknown, res: unknown) => void,
      ): void;
      choose_finish(res: unknown): number;
    }
    export class Entry {
      constructor(opts?: { placeholder_text?: string; hexpand?: boolean });
      get_text(): string;
      set_text(text: string): void;
    }
    export class FileDialog {
      constructor(opts?: { title?: string });
      open(parent: unknown, cancellable: null, cb: (source: unknown, res: unknown) => void): void;
      open_finish(res: unknown): import("gi://Gio").default.GioFile;
      save(parent: unknown, cancellable: null, cb: (source: unknown, res: unknown) => void): void;
      save_finish(res: unknown): import("gi://Gio").default.GioFile;
    }
  }
  export default Gtk;
}

declare module "gi://Adw" {
  namespace Adw {
    export interface AdwPreferencesWindow {
      add(page: unknown): void;
      add_toast(toast: unknown): void;
      connect(signal: string, cb: (...args: unknown[]) => unknown): number;
      announce?(message: string, priority: number): void;
    }
    export class PreferencesPage {
      constructor(opts: { title: string; icon_name?: string });
      add(group: unknown): void;
      remove(group: unknown): void;
    }
    export class PreferencesGroup {
      constructor(opts?: { title?: string; description?: string; visible?: boolean });
      visible: boolean;
      add(row: unknown): void;
      remove(row: unknown): void;
      set_description(description: string): void;
    }
    export class SwitchRow {
      constructor(opts: { title: string; subtitle?: string; active?: boolean; sensitive?: boolean });
      active: boolean;
      sensitive: boolean;
      subtitle: string;
      add_suffix(widget: unknown): void;
      connect(signal: string, cb: () => void): number;
    }
    export class ComboRow {
      constructor(opts: {
        title: string;
        subtitle?: string;
        model?: unknown;
        selected?: number;
      });
      selected: number;
      model: unknown;
      add_suffix(widget: unknown): void;
      connect(signal: string, cb: () => void): number;
    }
    export class SpinRow {
      constructor(opts: { title: string; subtitle?: string; adjustment: unknown; sensitive?: boolean });
      value: number;
      sensitive: boolean;
      connect(signal: string, cb: () => void): number;
    }
    export class ActionRow {
      constructor(opts: { title: string; subtitle?: string });
      visible: boolean;
      add_prefix(widget: unknown): void;
      add_suffix(widget: unknown): void;
      set_subtitle(text: string): void;
      set_title(text: string): void;
    }
    export class EntryRow {
      constructor(opts: { title: string; text?: string; show_apply_button?: boolean });
      text: string;
      show_apply_button: boolean;
      add_prefix(widget: unknown): void;
      add_suffix(widget: unknown): void;
      connect(signal: string, cb: () => void): number;
      update_property(props: number[], values: unknown[]): void;
    }
    export class Toast {
      constructor(opts: { title: string; timeout?: number });
    }
  }
  export default Adw;
}

declare module "resource:///org/gnome/shell/extensions/extension.js" {
  export class Extension {
    readonly metadata: { uuid: string; name: string; "version-name"?: string };
    readonly path: string;
    constructor(metadata: unknown);
    getSettings(schema?: string): import("gi://Gio").default.GioSettings;
    openPreferences(): void;
  }
}

declare module "resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js" {
  export class ExtensionPreferences {
    readonly metadata: { uuid: string; name: string; "version-name"?: string };
    readonly path: string;
    getSettings(schema?: string): import("gi://Gio").default.GioSettings;
  }
}

declare module "resource:///org/gnome/shell/ui/main.js" {
  export const layoutManager: {
    monitors: Array<{ index: number; x: number; y: number; width: number; height: number }>;
    primaryIndex: number;
    uiGroup: import("gi://St").default.Widget;
    connect(signal: string, cb: () => void): number;
    disconnect(id: number): void;
  };
  export const wm: {
    addKeybinding(
      name: string,
      settings: import("gi://Gio").default.GioSettings,
      flags: number,
      modes: number,
      handler: () => void,
    ): void;
    removeKeybinding(name: string): void;
  };
  export const panel: {
    addToStatusArea(role: string, indicator: unknown): void;
  };
  export function pushModal(actor: import("gi://St").default.Widget): unknown;
  export function popModal(grab: unknown): void;
}

declare module "resource:///org/gnome/shell/ui/panelMenu.js" {
  export class Button {
    accessible_name: string;
    readonly menu: {
      removeAll(): void;
      addMenuItem(item: unknown): void;
      connect(signal: string, cb: (...args: unknown[]) => void): number;
      disconnect(id: number): void;
    };
    constructor(menuAlignment: number, nameText: string, dontCreateMenu?: boolean);
    add_child(actor: import("gi://St").default.Widget): void;
    destroy(): void;
  }
}

declare module "resource:///org/gnome/shell/ui/popupMenu.js" {
  export class PopupMenuItem {
    constructor(text: string, params?: { reactive?: boolean });
    setOrnament(ornament: number): void;
    setSensitive(sensitive: boolean): void;
    connect(signal: string, cb: () => void): number;
  }
  export class PopupSwitchMenuItem {
    constructor(text: string, active: boolean);
    setSensitive(sensitive: boolean): void;
    connect(signal: string, cb: (_item: unknown, state: boolean) => void): number;
  }
  export class PopupSubMenuMenuItem {
    readonly menu: {
      addMenuItem(item: unknown): void;
    };
    constructor(text: string);
  }
  export class PopupSeparatorMenuItem {
    constructor(text?: string);
  }
  export const Ornament: { NONE: number; DOT: number; CHECK: number };
}

declare const global: {
  display: {
    get_focus_window(): import("gi://Meta").default.MetaWindow | null;
    get_monitor_neighbor_index(monitor: number, dir: number): number;
    connect(signal: string, cb: (...args: unknown[]) => void): number;
    disconnect(id: number): void;
  };
  workspace_manager: {
    get_n_workspaces(): number;
    get_active_workspace_index(): number;
    get_active_workspace(): {
      index(): number;
      activate(timestamp: number): void;
      get_work_area_for_monitor(monitorIndex: number): import("gi://Meta").default.MetaRectangle;
    };
    get_workspace_by_index(index: number): {
      index(): number;
      activate(timestamp: number): void;
      get_work_area_for_monitor(monitorIndex: number): import("gi://Meta").default.MetaRectangle;
    } | null;
    connect(signal: string, cb: (...args: unknown[]) => void): number;
    disconnect(id: number): void;
  };
  get_window_actors(): Array<{ meta_window?: import("gi://Meta").default.MetaWindow }>;
  get_current_time(): number;
  get_pointer(): [number, number, number];
};

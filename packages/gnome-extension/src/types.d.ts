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
  }
  export default GLib;
}

declare module "gi://Gio" {
  namespace Gio {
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
      load_contents(cancellable: null): [boolean, Uint8Array, string];
      replace_contents(
        contents: Uint8Array,
        etag: string | null,
        makeBackup: boolean,
        flags: number,
        cancellable: null,
      ): [boolean, string];
    }
    export const FileCreateFlags: { REPLACE_DESTINATION: number };
    export const File: { new_for_path(path: string): GioFile };
    export class FileIcon {
      constructor(opts: { file: GioFile });
    }
    export class Settings {
      constructor(opts: { schema_id: string });
      get_string(key: string): string;
      set_string(key: string, value: string): boolean;
      get_strv(key: string): string[];
      set_strv(key: string, value: string[]): boolean;
      connect(signal: string, cb: (...args: unknown[]) => void): number;
      disconnect(id: number): void;
    }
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
      add_child(child: Widget): void;
      remove_all_children(): void;
      set_position(x: number, y: number): void;
      set_size(width: number, height: number): void;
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
    export class Icon extends Widget {}
  }
  export default St;
}

declare module "gi://Gtk" {
  namespace Gtk {
    export const Align: { CENTER: number; START: number; END: number; FILL: number };
    export const Orientation: { HORIZONTAL: number; VERTICAL: number };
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
      constructor(opts?: { label?: string; valign?: number; css_classes?: string[] });
      connect(signal: string, cb: () => void): number;
      set_label(label: string): void;
    }
    export class Box {
      constructor(opts?: { orientation?: number; spacing?: number });
      append(child: unknown): void;
    }
    export class Image {
      static new_from_file(filename: string): Image;
      pixel_size: number;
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
    }
    export class PreferencesPage {
      constructor(opts: { title: string; icon_name?: string });
      add(group: unknown): void;
    }
    export class PreferencesGroup {
      constructor(opts: { title: string; description?: string });
      add(row: unknown): void;
      remove(row: unknown): void;
    }
    export class SwitchRow {
      constructor(opts: { title: string; subtitle?: string; active?: boolean });
      active: boolean;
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
      connect(signal: string, cb: () => void): number;
    }
    export class SpinRow {
      constructor(opts: { title: string; subtitle?: string; adjustment: unknown });
      value: number;
      connect(signal: string, cb: () => void): number;
    }
    export class ActionRow {
      constructor(opts: { title: string; subtitle?: string });
      add_prefix(widget: unknown): void;
      add_suffix(widget: unknown): void;
      set_subtitle(text: string): void;
    }
    export class EntryRow {
      constructor(opts: { title: string; text?: string });
      text: string;
      add_suffix(widget: unknown): void;
      connect(signal: string, cb: () => void): number;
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
    readonly menu: {
      removeAll(): void;
      addMenuItem(item: unknown): void;
      connect(signal: string, cb: () => void): number;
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
      get_work_area_for_monitor(monitorIndex: number): import("gi://Meta").default.MetaRectangle;
    };
    connect(signal: string, cb: (...args: unknown[]) => void): number;
    disconnect(id: number): void;
  };
  get_pointer(): [number, number, number];
};

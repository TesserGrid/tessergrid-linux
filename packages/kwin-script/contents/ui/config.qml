import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

ColumnLayout {
    id: configRoot
    spacing: 12

    property alias cfg_enableDragToSnap: enableDragCheck.checked
    property alias cfg_dragTrigger: triggerCombo.currentValue
    property alias cfg_enableDividerAutoSpan: autoSpanCheck.checked
    property alias cfg_dividerSpanThreshold: thresholdSpin.value
    property alias cfg_enableLinkedWindowResizing: linkedResizeCheck.checked
    property alias cfg_lockGridLayout: lockGridCheck.checked
    property alias cfg_excludedAppIdentifiers: excludedField.text

    CheckBox {
        id: enableDragCheck
        text: "Enable Drag-to-Snap Overlay"
    }

    RowLayout {
        Label { text: "Drag Activation Key:" }
        ComboBox {
            id: triggerCombo
            textRole: "label"
            valueRole: "value"
            model: [
                { label: "Shift", value: "shift" },
                { label: "Super (Meta)", value: "super" },
                { label: "Alt", value: "alt" },
                { label: "Control (Ctrl)", value: "control" },
                { label: "None (Always on Drag)", value: "none" }
            ]
        }
    }

    CheckBox {
        id: autoSpanCheck
        text: "Auto-Span Across Dividers & Corners"
    }

    RowLayout {
        Label { text: "Divider Span Sensitivity (px):" }
        SpinBox {
            id: thresholdSpin
            from: 0
            to: 48
            stepSize: 2
        }
    }

    CheckBox {
        id: linkedResizeCheck
        text: "Enable Linked Window Resizing"
    }

    CheckBox {
        id: lockGridCheck
        text: "Lock Grid Layout"
    }

    RowLayout {
        Layout.fillWidth: true
        Label { text: "Excluded App Classes (comma-separated):" }
        TextField {
            id: excludedField
            Layout.fillWidth: true
            placeholderText: "e.g. krunner, plasmashell"
        }
    }

    Label {
        text: "Configure keyboard shortcuts in System Settings → Keyboard → Shortcuts → KWin (search 'TesserGrid')."
        wrapMode: Text.WordWrap
        opacity: 0.75
        Layout.fillWidth: true
    }
}

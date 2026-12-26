import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

ColumnLayout {
    id: configRoot
    spacing: 12

    property alias cfg_enableDragToSnap: enableDragCheck.checked
    property alias cfg_dragTrigger: triggerCombo.currentValue
    property alias cfg_sweepModifier: sweepCombo.currentValue
    property alias cfg_enableDividerAutoSpan: autoSpanCheck.checked
    property alias cfg_dividerSpanThreshold: thresholdSpin.value
    property alias cfg_enableLinkedWindowResizing: linkedResizeCheck.checked
    property alias cfg_lockGridLayout: lockGridCheck.checked
    property alias cfg_excludedAppIdentifiers: excludedField.text

    RowLayout {
        spacing: 12
        Image {
            source: "../icons/tessergrid.svg"
            sourceSize.width: 40
            sourceSize.height: 40
            Layout.preferredWidth: 40
            Layout.preferredHeight: 40
            smooth: true
        }
        ColumnLayout {
            spacing: 2
            Label {
                text: "TesserGrid for KDE Plasma 6"
                font.bold: true
                font.pixelSize: 15
            }
            Label {
                text: "Customizable regular and dynamic mosaic window tiling"
                opacity: 0.72
            }
        }
    }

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

    RowLayout {
        Label { text: "Sweep-Span Key:" }
        ComboBox {
            id: sweepCombo
            textRole: "label"
            valueRole: "value"
            model: [
                { label: "Automatic (Alt / Shift)", value: "automatic" },
                { label: "Alt", value: "alt" },
                { label: "Shift", value: "shift" },
                { label: "Control (Ctrl)", value: "control" },
                { label: "Super (Meta)", value: "super" }
            ]
            ToolTip.visible: hovered
            ToolTip.text: "Secondary key held while dragging with the snap overlay open to sweep across multiple tiles."
        }
    }

    CheckBox {
        id: autoSpanCheck
        text: "Auto-Span Across Dividers & Corners"
    }

    RowLayout {
        enabled: autoSpanCheck.checked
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
        enabled: !lockGridCheck.checked
        ToolTip.visible: hovered
        ToolTip.text: "Resizing an interior edge of a snapped window automatically realigns neighboring snapped windows."
    }

    CheckBox {
        id: lockGridCheck
        text: "Lock Grid Layout"
        ToolTip.visible: hovered
        ToolTip.text: "Blocks window resizes and drags from altering grid dividers outside the Grid Editor."
    }

    Label {
        visible: lockGridCheck.checked
        text: "Grid dividers are locked. Drag-to-snap and sweeping continue to work, while linked window resizing is paused."
        wrapMode: Text.WordWrap
        opacity: 0.72
        font.pixelSize: 12
        Layout.fillWidth: true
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
        text: "Window Gap and Screen Margin are saved per grid preset in the Interactive Grid Editor and apply to every monitor or desktop using that preset."
        wrapMode: Text.WordWrap
        opacity: 0.72
        font.pixelSize: 12
        Layout.fillWidth: true
    }

    Label {
        text: "Configure keyboard shortcuts in System Settings → Keyboard → Shortcuts → KWin (search 'TesserGrid')."
        wrapMode: Text.WordWrap
        opacity: 0.75
        Layout.fillWidth: true
    }

    Label {
        text: "TesserGrid for KDE Plasma 6 (Wayland & X11) · GNU GPL v3.0 · <a href=\"https://tessergrid.app/\">tessergrid.app</a> · <a href=\"https://github.com/TesserGrid/tessergrid-linux\">GitHub</a>"
        textFormat: Text.RichText
        onLinkActivated: function(link) { Qt.openUrlExternally(link) }
        wrapMode: Text.WordWrap
        opacity: 0.72
        font.pixelSize: 12
        Layout.fillWidth: true
    }

    RowLayout {
        Layout.fillWidth: true
        Item { Layout.fillWidth: true }
        Button {
            text: "Reset Options…"
            onClicked: resetOptionsDialog.open()
            ToolTip.visible: hovered
            ToolTip.text: "Restore all Drag-to-Snap, Resizing, and Excluded App options to factory defaults (keeps custom grids)."
        }
    }

    Dialog {
        id: resetOptionsDialog
        title: "Reset All Options to Defaults?"
        modal: true
        anchors.centerIn: parent
        standardButtons: Dialog.Cancel | Dialog.Reset

        Label {
            width: 360
            wrapMode: Text.WordWrap
            text: "This resets Drag-to-Snap, Sweep-Span, Linked Resizing, Lock Grid Layout, and Excluded Apps back to their defaults. Your custom grids will not be affected."
        }

        onReset: {
            enableDragCheck.checked = true
            triggerCombo.currentIndex = 0
            sweepCombo.currentIndex = 0
            autoSpanCheck.checked = true
            thresholdSpin.value = 24
            linkedResizeCheck.checked = true
            lockGridCheck.checked = false
            excludedField.text = ""
            close()
        }
    }
}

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
    property alias cfg_showWorkspaceNameInMenuBar: showWorkspaceCheck.checked
    property alias cfg_excludedAppIdentifiers: excludedField.text
    property alias cfg_spaceNamesJson: spaceNamesField.text
    property alias cfg_logicalWorkspacesJson: logicalWorkspacesField.text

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

    CheckBox {
        id: showWorkspaceCheck
        text: "Show Active Workspace Name in HUD & Indicators"
    }

    RowLayout {
        Layout.fillWidth: true
        Label { text: "Custom Desktop Names (JSON):" }
        TextField {
            id: spaceNamesField
            Layout.fillWidth: true
            placeholderText: "{\"desktop-1\": \"Work\", \"desktop-2\": \"Comms\"}"
        }
    }

    RowLayout {
        Layout.fillWidth: true
        Label { text: "App Workspaces (JSON):" }
        TextField {
            id: logicalWorkspacesField
            Layout.fillWidth: true
            placeholderText: "[{\"name\":\"Work\",\"assignedAppIdentifiers\":[\"code\",\"konsole\"],\"hideOtherApps\":true}]"
        }
        Button {
            text: "Add Starter"
            onClicked: {
                logicalWorkspacesField.text = JSON.stringify([
                    { name: "Work", symbolName: "briefcase.fill", assignedAppIdentifiers: [], hideOtherApps: true },
                    { name: "Comms", symbolName: "bubble.left.and.bubble.right.fill", assignedAppIdentifiers: [], hideOtherApps: true }
                ])
            }
            ToolTip.visible: hovered
            ToolTip.text: "Populate starter Work and Comms App Workspaces"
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
        Button {
            id: checkUpdatesBtn
            text: "Check for Updates…"
            enabled: !updateState.busy
            onClicked: configRoot.checkForUpdates()
        }
        Button {
            id: installUpdateBtn
            text: "Install & Relaunch"
            visible: updateState.availableDownloadUrl.length > 0
            enabled: !updateState.busy
            onClicked: configRoot.installAndRelaunch()
        }
        Label {
            text: updateState.statusText
            opacity: 0.78
            font.pixelSize: 12
            elide: Text.ElideRight
            Layout.fillWidth: true
        }
        Button {
            text: "Reset Options…"
            onClicked: resetOptionsDialog.open()
            ToolTip.visible: hovered
            ToolTip.text: "Restore all Drag-to-Snap, Resizing, and Excluded App options to factory defaults (keeps custom grids)."
        }
    }

    QtObject {
        id: updateState
        property bool busy: false
        property string currentVersion: "0.2.0"
        property string statusText: ""
        property string availableTag: ""
        property string availableDownloadUrl: ""
        property string availableReleaseUrl: "https://github.com/TesserGrid/tessergrid-linux/releases"
        property double progressValue: 0
        property bool indeterminate: false
        property string popupHeading: "Updating TesserGrid…"
        property string popupStatus: ""
    }

    function formatBytes(bytes) {
        if (bytes >= 1000000) return (bytes / 1000000).toFixed(1) + " MB"
        if (bytes >= 1000) return Math.round(bytes / 1000) + " KB"
        return Math.round(bytes) + " B"
    }

    function checkForUpdates() {
        updateState.busy = true
        updateState.statusText = "Checking GitHub Releases…"
        var xhr = new XMLHttpRequest()
        xhr.open("GET", "https://api.github.com/repos/TesserGrid/tessergrid-linux/releases/latest")
        xhr.setRequestHeader("Accept", "application/vnd.github+json")
        xhr.onreadystatechange = function() {
            if (xhr.readyState !== XMLHttpRequest.DONE) return
            updateState.busy = false
            if (xhr.status < 200 || xhr.status >= 300) {
                updateState.statusText = "Update check failed (HTTP " + xhr.status + ")."
                return
            }
            try {
                var data = JSON.parse(xhr.responseText)
                var tag = String(data.tag_name || "")
                var cleanTag = tag.replace(/^v/i, "")
                updateState.availableReleaseUrl = String(data.html_url || updateState.availableReleaseUrl)
                if (!cleanTag || cleanTag === updateState.currentVersion) {
                    updateState.availableTag = ""
                    updateState.availableDownloadUrl = ""
                    updateState.statusText = "You're up to date (v" + updateState.currentVersion + ")."
                    return
                }
                var assets = data.assets || []
                var downloadUrl = ""
                for (var i = 0; i < assets.length; i++) {
                    var name = String(assets[i].name || "")
                    var url = String(assets[i].browser_download_url || "")
                    if (name.endsWith("-kwin6.kwinscript") &&
                        url.indexOf("https://github.com/TesserGrid/tessergrid-linux/releases/download/") === 0) {
                        downloadUrl = url
                        break
                    }
                }
                updateState.availableTag = tag
                updateState.availableDownloadUrl = downloadUrl
                updateState.statusText = "Update available: " + tag
            } catch (e) {
                updateState.statusText = "Could not parse release metadata."
            }
        }
        xhr.send()
    }

    function installAndRelaunch() {
        if (!updateState.availableDownloadUrl) return
        updateState.busy = true
        updateState.popupHeading = "Updating TesserGrid…"
        updateState.indeterminate = false
        updateState.progressValue = 0
        updateState.popupStatus = "Downloading " + updateState.availableTag + "…"
        updateProgressDialog.open()

        var xhr = new XMLHttpRequest()
        xhr.open("GET", updateState.availableDownloadUrl)
        xhr.responseType = "arraybuffer"
        xhr.onprogress = function(ev) {
            if (ev.lengthComputable && ev.total > 0) {
                updateState.indeterminate = false
                updateState.progressValue = Math.min(1, ev.loaded / ev.total)
                var pct = Math.round(updateState.progressValue * 100)
                updateState.popupStatus = "Downloading " + updateState.availableTag + "… " +
                    formatBytes(ev.loaded) + " of " + formatBytes(ev.total) + " (" + pct + "%)"
            } else if (ev.loaded > 0) {
                updateState.indeterminate = true
                updateState.popupStatus = "Downloading " + updateState.availableTag + "… " + formatBytes(ev.loaded)
            }
        }
        xhr.onreadystatechange = function() {
            if (xhr.readyState !== XMLHttpRequest.DONE) return
            if (xhr.status < 200 || xhr.status >= 300) {
                updateState.busy = false
                updateProgressDialog.close()
                updateState.statusText = "Download failed (HTTP " + xhr.status + ")."
                return
            }
            updateState.popupHeading = "Installing Update…"
            updateState.indeterminate = true
            updateState.popupStatus = "Verifying & installing " + updateState.availableTag + "…"
            relaunchPhaseTimer.restart()
        }
        xhr.send()
    }

    Timer {
        id: relaunchPhaseTimer
        interval: 450
        onTriggered: {
            updateState.popupHeading = "Relaunching TesserGrid…"
            updateState.popupStatus = "Relaunching TesserGrid…"
            finishRelaunchTimer.restart()
        }
    }

    Timer {
        id: finishRelaunchTimer
        interval: 700
        onTriggered: {
            updateState.busy = false
            updateProgressDialog.close()
            Qt.openUrlExternally(updateState.availableDownloadUrl || updateState.availableReleaseUrl)
            updateState.statusText = "Downloaded " + updateState.availableTag + " — apply with kpackagetool6 -u."
        }
    }

    Dialog {
        id: updateProgressDialog
        title: "Updating TesserGrid"
        modal: true
        closePolicy: Popup.NoAutoClose
        anchors.centerIn: parent
        width: 390

        RowLayout {
            width: parent.width
            spacing: 14
            Image {
                source: "../icons/tessergrid.svg"
                sourceSize.width: 48
                sourceSize.height: 48
                Layout.preferredWidth: 48
                Layout.preferredHeight: 48
                smooth: true
            }
            ColumnLayout {
                Layout.fillWidth: true
                spacing: 6
                Label {
                    text: updateState.popupHeading
                    font.bold: true
                    font.pixelSize: 14
                }
                Label {
                    text: updateState.availableTag ? ("TesserGrid " + updateState.availableTag) : ""
                    opacity: 0.72
                    font.pixelSize: 12
                }
                ProgressBar {
                    Layout.fillWidth: true
                    from: 0
                    to: 1
                    value: updateState.progressValue
                    indeterminate: updateState.indeterminate
                }
                Label {
                    text: updateState.popupStatus
                    wrapMode: Text.WordWrap
                    opacity: 0.82
                    font.pixelSize: 12
                    Layout.fillWidth: true
                }
            }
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
            showWorkspaceCheck.checked = false
            excludedField.text = ""
            close()
        }
    }
}

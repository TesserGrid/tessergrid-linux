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
    property alias cfg_isPaused: pauseCheck.checked
    property alias cfg_restoreSizeOnUnsnap: unsnapCheck.checked
    property alias cfg_automaticTiling: automaticTilingCheck.checked
    property alias cfg_enableEdgeSnapping: edgeSnapCheck.checked
    property alias cfg_dragActivationDelayMs: delaySpin.value
    property alias cfg_showVisualFeedback: visualFeedbackCheck.checked
    property alias cfg_overlayOpacity: opacitySpin.value
    property alias cfg_autoRealignOnDisplayChange: autoRealignCheck.checked
    property alias cfg_followWindowToDesktop: followDesktopCheck.checked
    property alias cfg_realignWindowOnDesktopMove: realignDesktopCheck.checked
    property alias cfg_showWorkspaceNameInMenuBar: showWorkspaceCheck.checked
    property alias cfg_excludedAppIdentifiers: excludedField.text
    property alias cfg_spaceNamesJson: spaceNamesField.text
    property alias cfg_logicalWorkspacesJson: logicalWorkspacesField.text
    property alias cfg_windowRulesJson: windowRulesField.text

    property bool updateBusy: false
    property string currentVersion: "0.3.0"
    property string updateStatusText: ""
    property string availableTag: ""
    property string availableDownloadUrl: ""
    property string availableReleaseUrl: "https://github.com/TesserGrid/tessergrid-linux/releases"
    property var activeXhr: null

    Component.onDestruction: {
        if (activeXhr) {
            try { activeXhr.abort() } catch (e) {}
            activeXhr = null
        }
    }

    function compareVersions(a, b) {
        var pa = String(a || "").replace(/^v/i, "").split("-")[0].split(".")
        var pb = String(b || "").replace(/^v/i, "").split("-")[0].split(".")
        for (var i = 0; i < 3; i++) {
            var na = parseInt(pa[i] || "0", 10) || 0
            var nb = parseInt(pb[i] || "0", 10) || 0
            if (na !== nb) return na - nb
        }
        return 0
    }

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
                opacity: 0.85
            }
        }
    }

    CheckBox {
        id: pauseCheck
        text: "Pause TesserGrid (suspend drag-to-snap, rules, and shortcuts)"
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

    CheckBox {
        id: unsnapCheck
        text: "Restore Original Window Size on Drag (Unsnap)"
    }

    CheckBox {
        id: automaticTilingCheck
        text: "Automatically Tile Windows"
        ToolTip.visible: hovered
        ToolTip.text: "Keep the current arrangement until a window opens, closes, minimizes, or returns. Then use the current grid, leaving tiles occupied by app rules alone."
    }

    CheckBox {
        id: edgeSnapCheck
        text: "Drag-to-Edge Snapping (top = grid, sides = halves)"
    }

    RowLayout {
        Label { text: "Overlay Activation Delay (ms):" }
        SpinBox {
            id: delaySpin
            from: 0
            to: 500
            stepSize: 25
        }
        Label { text: "Overlay Opacity (%):" }
        SpinBox {
            id: opacitySpin
            from: 40
            to: 100
            stepSize: 5
        }
    }

    CheckBox {
        id: visualFeedbackCheck
        text: "Show Snap Flash & Toast HUD Feedback"
    }

    CheckBox {
        id: autoRealignCheck
        text: "Auto-Realign Snapped Windows on Display Changes"
    }

    CheckBox {
        id: followDesktopCheck
        text: "Follow Window When Moving to Another Desktop"
    }

    CheckBox {
        id: realignDesktopCheck
        text: "Re-snap Window to Destination Desktop's Grid"
    }

    Label {
        visible: lockGridCheck.checked
        text: "Grid dividers are locked. Drag-to-snap and sweeping continue to work, while linked window resizing is paused."
        wrapMode: Text.WordWrap
        opacity: 0.85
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
            Accessible.name: "Excluded App Classes"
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
            Accessible.name: "Custom Desktop Names JSON"
        }
    }

    RowLayout {
        Layout.fillWidth: true
        Label { text: "App Workspaces (JSON):" }
        TextField {
            id: logicalWorkspacesField
            Layout.fillWidth: true
            placeholderText: "[{\"name\":\"Work\",\"assignedAppIdentifiers\":[\"code\",\"konsole\"],\"hideOtherApps\":true}]"
            Accessible.name: "App Workspaces JSON"
        }
        Button {
            text: "Add Starter"
            Accessible.name: "Populate starter Work and Comms App Workspaces"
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

    RowLayout {
        Layout.fillWidth: true
        Label { text: "App Auto-Snap Rules (JSON):" }
        TextField {
            id: windowRulesField
            Layout.fillWidth: true
            placeholderText: "[{\"appIdentifier\":\"konsole\",\"tileIndex\":1,\"isEnabled\":true}]"
            Accessible.name: "Per-App Auto-Snap Rules JSON"
        }
    }

    Label {
        text: "Window Gap and Screen Margin are saved per grid preset in the Interactive Grid Editor and apply to every monitor or desktop using that preset."
        wrapMode: Text.WordWrap
        opacity: 0.85
        font.pixelSize: 12
        Layout.fillWidth: true
    }

    Label {
        text: "Configure keyboard shortcuts in System Settings → Keyboard → Shortcuts → KWin (search 'TesserGrid')."
        wrapMode: Text.WordWrap
        opacity: 0.85
        Layout.fillWidth: true
    }

    Label {
        text: "TesserGrid for KDE Plasma 6 (Wayland & X11) · GNU GPL v3.0 · <a href=\"https://tessergrid.app/\">tessergrid.app</a> · <a href=\"https://github.com/TesserGrid/tessergrid-linux\">GitHub</a>"
        textFormat: Text.RichText
        onLinkActivated: function(link) { Qt.openUrlExternally(link) }
        wrapMode: Text.WordWrap
        opacity: 0.85
        font.pixelSize: 12
        Layout.fillWidth: true
    }

    RowLayout {
        Layout.fillWidth: true
        Button {
            id: checkUpdatesBtn
            text: "Check for Updates…"
            enabled: !configRoot.updateBusy
            Accessible.name: "Check GitHub Releases for TesserGrid updates"
            onClicked: configRoot.checkForUpdates()
        }
        Button {
            id: downloadUpdateBtn
            text: "Download Package…"
            visible: configRoot.availableDownloadUrl.length > 0
            enabled: !configRoot.updateBusy
            Accessible.name: "Download verified KWin script package"
            onClicked: configRoot.openVerifiedPackageDownload()
        }
        Label {
            text: configRoot.updateStatusText
            opacity: 0.88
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

    function checkForUpdates() {
        if (configRoot.activeXhr) {
            try { configRoot.activeXhr.abort() } catch (e) {}
            configRoot.activeXhr = null
        }
        configRoot.updateBusy = true
        configRoot.updateStatusText = "Checking GitHub Releases…"
        var xhr = new XMLHttpRequest()
        configRoot.activeXhr = xhr
        xhr.open("GET", "https://api.github.com/repos/TesserGrid/tessergrid-linux/releases/latest")
        xhr.setRequestHeader("Accept", "application/vnd.github+json")
        xhr.onreadystatechange = function() {
            if (xhr.readyState !== XMLHttpRequest.DONE) return
            if (configRoot.activeXhr === xhr) configRoot.activeXhr = null
            configRoot.updateBusy = false
            if (xhr.status < 200 || xhr.status >= 300) {
                configRoot.updateStatusText = "Update check failed (HTTP " + xhr.status + ")."
                return
            }
            try {
                var data = JSON.parse(xhr.responseText)
                if (data.draft === true) {
                    configRoot.updateStatusText = "No published release metadata found."
                    return
                }
                var tag = String(data.tag_name || "")
                var cleanTag = tag.replace(/^v/i, "")
                configRoot.availableReleaseUrl = String(data.html_url || configRoot.availableReleaseUrl)
                if (!cleanTag || configRoot.compareVersions(cleanTag, configRoot.currentVersion) <= 0) {
                    configRoot.availableTag = ""
                    configRoot.availableDownloadUrl = ""
                    configRoot.updateStatusText = "You're up to date (v" + configRoot.currentVersion + ")."
                    return
                }
                var assets = data.assets || []
                var downloadUrl = ""
                for (var i = 0; i < assets.length; i++) {
                    var name = String(assets[i].name || "")
                    var url = String(assets[i].browser_download_url || "")
                    if (name.endsWith("-kwin6.kwinscript") &&
                        url.indexOf("https://github.com/TesserGrid/tessergrid-linux/releases/download/") === 0 &&
                        url.indexOf("..") === -1) {
                        downloadUrl = url
                        break
                    }
                }
                configRoot.availableTag = tag
                configRoot.availableDownloadUrl = downloadUrl
                configRoot.updateStatusText = downloadUrl
                    ? ("Update available: " + tag)
                    : ("Update available: " + tag + " (see GitHub Releases)")
            } catch (e) {
                configRoot.updateStatusText = "Could not parse release metadata."
            }
        }
        xhr.send()
    }

    function openVerifiedPackageDownload() {
        var targetUrl = configRoot.availableDownloadUrl || configRoot.availableReleaseUrl
        if (!targetUrl) return
        Qt.openUrlExternally(targetUrl)
        configRoot.updateStatusText = "Opened " + configRoot.availableTag + " — install with: kpackagetool6 -t KWin/Script -u <file>.kwinscript"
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
            pauseCheck.checked = false
            enableDragCheck.checked = true
            triggerCombo.currentIndex = 0
            sweepCombo.currentIndex = 0
            autoSpanCheck.checked = true
            thresholdSpin.value = 24
            linkedResizeCheck.checked = true
            lockGridCheck.checked = false
            unsnapCheck.checked = true
            automaticTilingCheck.checked = false
            edgeSnapCheck.checked = false
            delaySpin.value = 0
            visualFeedbackCheck.checked = true
            opacitySpin.value = 100
            autoRealignCheck.checked = true
            followDesktopCheck.checked = true
            realignDesktopCheck.checked = true
            showWorkspaceCheck.checked = false
            excludedField.text = ""
            close()
        }
    }
}

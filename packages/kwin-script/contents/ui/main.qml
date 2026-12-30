import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import QtQuick.Window as QtWindow
import org.kde.kwin
import "../code/kwinEngine.mjs" as TesserGrid

Item {
    id: root

    property var engine: null
    property var shortcutSpecs: TesserGrid.getKWinShortcutSpecs()
    property var workspaceShortcutSpecs: TesserGrid.getKWinWorkspaceShortcutSpecs()
    property var windowMap: ({})
    property var overlayModel: null
    property var quickSnapModel: null
    property var editorModel: null
    property string toastTitle: ""
    property string toastSubtitle: ""
    property var toastDisplay: null
    property var activeMoveWindow: null
    property var activeResizeWindow: null
    property var pendingAutoTileCallback: null
    property int autoTileTimerToken: 0

    function toRect(r) {
        return { x: r.x, y: r.y, width: r.width, height: r.height }
    }

    function managedFromKWin(win) {
        if (!win || !win.normalWindow) return null
        var id = String(win.internalId)
        windowMap[id] = win
        return {
            id: id,
            appID: String(win.resourceClass || win.desktopFileName || ""),
            title: String(win.caption || ""),
            frame: toRect(win.frameGeometry),
            isMovable: Boolean(win.moveable),
            isResizable: Boolean(win.resizeable),
            isStandardWindow: Boolean(win.normalWindow)
        }
    }

    function currentModifiers() {
        var mods = Qt.keyboardModifiers
        return {
            shift: (mods & Qt.ShiftModifier) !== 0,
            control: (mods & Qt.ControlModifier) !== 0,
            alt: (mods & Qt.AltModifier) !== 0,
            super: (mods & Qt.MetaModifier) !== 0
        }
    }

    function readDisplays() {
        var screens = Workspace.screens
        var result = []
        for (var i = 0; i < screens.length; i++) {
            var s = screens[i]
            var work = Workspace.clientArea(KWin.MaximizeArea, s, Workspace.currentDesktop)
            result.push({
                id: String(s.serialNumber || s.name || ("screen-" + i)),
                name: String(s.name || ("Display " + (i + 1))),
                isPrimary: i === 0,
                frame: toRect(s.geometry),
                workArea: toRect(work)
            })
        }
        return result
    }

    function readActiveWorkspace() {
        var d = Workspace.currentDesktop
        if (!d) return null
        return {
            id: String(d.id || ("desktop-" + d.x11DesktopNumber)),
            index: Math.max(0, (d.x11DesktopNumber || 1) - 1),
            name: String(d.name || ("Desktop " + (d.x11DesktopNumber || 1))),
            isCurrent: true
        }
    }

    function readAllWorkspaces() {
        var desktops = Workspace.desktops || []
        var cur = Workspace.currentDesktop
        var result = []
        for (var i = 0; i < desktops.length; i++) {
            var d = desktops[i]
            result.push({
                id: String(d.id || ("desktop-" + (d.x11DesktopNumber || (i + 1)))),
                index: Math.max(0, (d.x11DesktopNumber || (i + 1)) - 1),
                name: String(d.name || ("Desktop " + (d.x11DesktopNumber || (i + 1)))),
                isCurrent: cur !== null && d === cur
            })
        }
        return result
    }

    function switchToKWinDesktop(spaceID) {
        var desktops = Workspace.desktops || []
        for (var i = 0; i < desktops.length; i++) {
            var d = desktops[i]
            var id = String(d.id || ("desktop-" + (d.x11DesktopNumber || (i + 1))))
            if (id === spaceID) {
                Workspace.currentDesktop = d
                return true
            }
        }
        return false
    }

    function moveKWinWindowToDesktop(windowID, spaceID, follow) {
        var w = windowMap[windowID]
        if (!w) return false
        var desktops = Workspace.desktops || []
        for (var i = 0; i < desktops.length; i++) {
            var d = desktops[i]
            var id = String(d.id || ("desktop-" + (d.x11DesktopNumber || (i + 1))))
            if (id === spaceID) {
                w.desktops = [d]
                if (follow) {
                    Workspace.currentDesktop = d
                    Workspace.activeWindow = w
                }
                return true
            }
        }
        return false
    }

    function readVisibleWindowsOnDisplay(displayID) {
        var displays = readDisplays()
        var targetDisplay = null
        for (var dIdx = 0; dIdx < displays.length; dIdx++) {
            if (displays[dIdx].id === displayID) {
                targetDisplay = displays[dIdx]
                break
            }
        }
        var curDesk = Workspace.currentDesktop
        var wins = Workspace.stackingOrder || Workspace.windows || []
        var result = []
        for (var i = wins.length - 1; i >= 0; i--) {
            var w = wins[i]
            if (!w || !w.normalWindow || w.minimized || w.fullScreen || !w.resizeable) continue
            if (curDesk && w.desktops && w.desktops.length > 0 && w.desktops.indexOf(curDesk) === -1) {
                continue
            }
            if (targetDisplay) {
                var r = w.frameGeometry
                var cx = r.x + r.width / 2
                var cy = r.y + r.height / 2
                var f = targetDisplay.frame
                if (cx < f.x || cx > f.x + f.width || cy < f.y || cy > f.y + f.height) continue
            }
            var m = managedFromKWin(w)
            if (m) result.push(m)
        }
        return result
    }

    function applyKWinAppVisibility(assignedSet, hideOtherApps, excludedSet) {
        var assignedLower = Object.create(null)
        assignedSet.forEach(function(v) {
            var key = String(v).trim().toLowerCase()
            if (key) assignedLower[key] = true
        })
        var excludedLower = Object.create(null)
        excludedSet.forEach(function(v) {
            var key = String(v).trim().toLowerCase()
            if (key) excludedLower[key] = true
        })

        var wins = Workspace.windows || []
        var assignedWins = []
        var otherWins = []
        for (var i = 0; i < wins.length; i++) {
            var w = wins[i]
            if (!w || !w.normalWindow) continue
            var resClass = String(w.resourceClass || "").trim().toLowerCase()
            var deskFile = String(w.desktopFileName || "").trim().toLowerCase()
            if (!resClass && !deskFile) continue

            var isAssigned = (resClass && assignedLower[resClass]) || (deskFile && assignedLower[deskFile])
            var isExcluded = (resClass && excludedLower[resClass]) || (deskFile && excludedLower[deskFile])
            if (isAssigned) {
                assignedWins.push(w)
            } else if (hideOtherApps && !isExcluded) {
                otherWins.push(w)
            }
        }

        // Never minimize everything on screen when zero assigned apps are running
        if (assignedWins.length === 0) return

        for (var a = 0; a < assignedWins.length; a++) {
            assignedWins[a].minimized = false
            if (a === 0) {
                Workspace.activeWindow = assignedWins[a]
            }
        }
        for (var o = 0; o < otherWins.length; o++) {
            otherWins[o].minimized = true
        }
    }

    function connectWindow(win) {
        if (!win || !win.normalWindow) return
        win.interactiveMoveResizeStarted.connect(function() {
            if (!engine) return
            var m = managedFromKWin(win)
            if (!m) return
            if (win.move) {
                if (engine.beginMoveDrag(m)) activeMoveWindow = win
            } else if (win.resize) {
                if (engine.beginResizeDrag(m, currentModifiers())) activeResizeWindow = win
            }
        })
        win.interactiveMoveResizeStepped.connect(function() {
            if (!engine) return
            if (activeMoveWindow === win) {
                var p = Workspace.cursorPos
                engine.updateMoveDrag(p.x, p.y, currentModifiers())
            } else if (activeResizeWindow === win) {
                engine.updateResizeDrag(toRect(win.frameGeometry), currentModifiers())
            }
        })
        win.interactiveMoveResizeFinished.connect(function() {
            if (!engine) return
            if (activeMoveWindow === win) {
                activeMoveWindow = null
                var p = Workspace.cursorPos
                engine.endMoveDrag(currentModifiers(), { x: p.x, y: p.y })
            } else if (activeResizeWindow === win) {
                activeResizeWindow = null
                engine.endResizeDrag(toRect(win.frameGeometry), currentModifiers())
            }
        })
        win.closed.connect(function() {
            var id = String(win.internalId)
            delete windowMap[id]
            if (engine) engine.onWindowClosed(id)
        })
        if (win.minimizedChanged) {
            win.minimizedChanged.connect(function() {
                if (engine) engine.notifyWindowMembershipChanged()
            })
        }
    }

    function syncConfig() {
        if (!engine) return
        engine.applyKConfigOverrides({
            isPaused: KWin.readConfig("isPaused", false),
            enableDragToSnap: KWin.readConfig("enableDragToSnap", true),
            dragTrigger: String(KWin.readConfig("dragTrigger", "shift")),
            sweepModifier: String(KWin.readConfig("sweepModifier", "automatic")),
            enableDividerAutoSpan: KWin.readConfig("enableDividerAutoSpan", true),
            dividerSpanThreshold: Number(KWin.readConfig("dividerSpanThreshold", 24)),
            enableLinkedWindowResizing: KWin.readConfig("enableLinkedWindowResizing", true),
            lockGridLayout: KWin.readConfig("lockGridLayout", false),
            restoreSizeOnUnsnap: KWin.readConfig("restoreSizeOnUnsnap", true),
            enableEdgeSnapping: KWin.readConfig("enableEdgeSnapping", false),
            dragActivationDelayMs: Number(KWin.readConfig("dragActivationDelayMs", 0)),
            showVisualFeedback: KWin.readConfig("showVisualFeedback", true),
            overlayOpacity: Number(KWin.readConfig("overlayOpacity", 100)) / 100.0,
            autoRealignOnDisplayChange: KWin.readConfig("autoRealignOnDisplayChange", true),
            automaticTiling: KWin.readConfig("automaticTiling", false),
            followWindowToDesktop: KWin.readConfig("followWindowToDesktop", true),
            realignWindowOnDesktopMove: KWin.readConfig("realignWindowOnDesktopMove", true),
            showWorkspaceNameInMenuBar: KWin.readConfig("showWorkspaceNameInMenuBar", false),
            excludedAppIdentifiers: String(KWin.readConfig("excludedAppIdentifiers", "")),
            spaceNamesJson: String(KWin.readConfig("spaceNamesJson", "")),
            logicalWorkspacesJson: String(KWin.readConfig("logicalWorkspacesJson", "")),
            windowRulesJson: String(KWin.readConfig("windowRulesJson", ""))
        })
    }

    Component.onCompleted: {
        var savedJson = String(KWin.readConfig("workspaceStateJson", ""))
        engine = TesserGrid.createKWinEngine(savedJson, {
            getDisplays: readDisplays,
            getActiveWorkspace: readActiveWorkspace,
            getWorkspaces: readAllWorkspaces,
            getFocusedWindow: function() { return managedFromKWin(Workspace.activeWindow) },
            getVisibleWindows: readVisibleWindowsOnDisplay,
            focusWindow: function(id) {
                var w = windowMap[id]
                if (!w) return false
                if (w.minimized) w.minimized = false
                Workspace.activeWindow = w
                return Workspace.activeWindow === w
            },
            scheduleTimer: function(delayMs, callback) {
                autoTileTimerToken += 1
                var token = autoTileTimerToken
                pendingAutoTileCallback = callback
                autoTileDebounceTimer.interval = Math.max(1, Number(delayMs) || 300)
                autoTileDebounceTimer.restart()
                return token
            },
            cancelTimer: function(handle) {
                if (handle === autoTileTimerToken) {
                    autoTileDebounceTimer.stop()
                    pendingAutoTileCallback = null
                }
            },
            isPointerDragActive: function() {
                return activeMoveWindow !== null || activeResizeWindow !== null
            },
            getWindowFrame: function(id) {
                var w = windowMap[id]
                return w ? toRect(w.frameGeometry) : null
            },
            setWindowFrame: function(id, frame) {
                var w = windowMap[id]
                if (!w) return false
                w.setMaximize(false, false)
                w.frameGeometry = Qt.rect(
                    Math.round(frame.x),
                    Math.round(frame.y),
                    Math.max(1, Math.round(frame.width)),
                    Math.max(1, Math.round(frame.height))
                )
                return true
            },
            switchToWorkspace: switchToKWinDesktop,
            moveWindowToWorkspace: moveKWinWindowToDesktop,
            applyWorkspaceAppVisibility: applyKWinAppVisibility,
            saveWorkspaceStateJson: function(_json) {
                // Layouts & runtime state stay live in-memory; KConfig updates via config UI.
            },
            onOverlayChanged: function(model) {
                overlayModel = model
                if (model && !activeMoveWindow) {
                    snapFlashTimer.restart()
                }
            },
            onQuickSnapChanged: function(model) {
                quickSnapModel = model
                if (model) {
                    quickSnapWindow.requestActivate()
                    quickSnapKeyScope.forceActiveFocus()
                }
            },
            onToast: function(display, title, subtitle) {
                toastDisplay = display
                toastTitle = title
                toastSubtitle = subtitle
                toastTimer.restart()
            },
            onEditorChanged: function(model) {
                editorModel = model
            }
        })

        syncConfig()

        var existing = Workspace.windows || []
        for (var j = 0; j < existing.length; j++) {
            connectWindow(existing[j])
        }
        Workspace.windowAdded.connect(function(win) {
            connectWindow(win)
            if (engine && win && win.normalWindow && !win.minimized && !win.fullScreen) {
                var m = managedFromKWin(win)
                if (m) engine.applyMatchingRuleToWindow(m)
                engine.notifyWindowMembershipChanged()
            }
        })
        if (Workspace.screensChanged) {
            Workspace.screensChanged.connect(function() {
                if (engine) engine.onDisplaysChanged()
            })
        }
        if (Workspace.currentDesktopChanged) {
            Workspace.currentDesktopChanged.connect(function() {
                if (engine) engine.onActiveWorkspaceChanged()
            })
        }
        Options.configChanged.connect(syncConfig)
    }

    Component.onDestruction: {
        autoTileDebounceTimer.stop()
        pendingAutoTileCallback = null
        if (engine) engine.dispose()
    }

    // Declarative KWin 6 ShortcutHandler instances (appear in KDE System Settings -> Shortcuts -> KWin)
    Repeater {
        model: root.shortcutSpecs
        delegate: Item {
            ShortcutHandler {
                name: modelData.id
                text: modelData.title
                sequence: modelData.defaultKey
                onActivated: {
                    if (root.engine) {
                        root.engine.handleShortcut(modelData.action)
                    }
                }
            }
        }
    }

    // Hybrid App Workspace & Virtual Desktop quick-switch shortcuts
    Repeater {
        model: root.workspaceShortcutSpecs
        delegate: Item {
            ShortcutHandler {
                name: modelData.id
                text: modelData.title
                sequence: modelData.defaultKey
                onActivated: {
                    if (!root.engine) return
                    if (modelData.kind === "workspace") {
                        root.engine.activateLogicalWorkspaceByIndex(modelData.index, true)
                    } else if (modelData.kind === "workspaceMove") {
                        root.engine.sendFrontWindowAppToLogicalWorkspaceByIndex(modelData.index, true)
                    } else if (modelData.kind === "clearWorkspace") {
                        root.engine.clearActiveLogicalWorkspace()
                    } else if (modelData.kind === "desktop") {
                        root.engine.switchToDesktopByIndex(modelData.index, true)
                    } else if (modelData.kind === "desktopMove") {
                        root.engine.moveFrontWindowToDesktopByIndex(modelData.index, true)
                    }
                }
            }
        }
    }

    Timer {
        id: snapFlashTimer
        interval: 420
        onTriggered: {
            if (!root.activeMoveWindow) {
                root.overlayModel = null
            }
        }
    }

    Timer {
        id: toastTimer
        interval: 1200
        onTriggered: {
            root.toastTitle = ""
            root.toastSubtitle = ""
        }
    }

    Timer {
        id: autoTileDebounceTimer
        interval: 300
        repeat: false
        onTriggered: {
            var cb = root.pendingAutoTileCallback
            root.pendingAutoTileCallback = null
            if (cb) cb()
        }
    }

    // Interactive Quick Snap Overlay Window
    QtWindow.Window {
        id: quickSnapWindow
        visible: root.quickSnapModel !== null
        opacity: root.quickSnapModel ? root.quickSnapModel.overlayOpacity : 1.0
        flags: Qt.FramelessWindowHint | Qt.WindowStaysOnTopHint | Qt.BypassWindowManagerHint
        color: "transparent"
        x: root.quickSnapModel ? root.quickSnapModel.display.workArea.x : 0
        y: root.quickSnapModel ? root.quickSnapModel.display.workArea.y : 0
        width: root.quickSnapModel ? root.quickSnapModel.display.workArea.width : 1
        height: root.quickSnapModel ? root.quickSnapModel.display.workArea.height : 1

        Item {
            id: quickSnapKeyScope
            anchors.fill: parent
            focus: true
            Keys.onPressed: function(event) {
                if (!root.engine || !root.quickSnapModel) return
                var shiftHeld = (event.modifiers & Qt.ShiftModifier) !== 0
                if (event.key === Qt.Key_Escape) {
                    root.engine.quickSnapCancel()
                    event.accepted = true
                    return
                }
                if (event.key === Qt.Key_Return || event.key === Qt.Key_Enter || (event.key === Qt.Key_Space && !shiftHeld)) {
                    root.engine.quickSnapCommit()
                    event.accepted = true
                    return
                }
                if (event.key === Qt.Key_Left) { root.engine.quickSnapNavigate("left", shiftHeld); event.accepted = true; return }
                if (event.key === Qt.Key_Right) { root.engine.quickSnapNavigate("right", shiftHeld); event.accepted = true; return }
                if (event.key === Qt.Key_Up) { root.engine.quickSnapNavigate("up", shiftHeld); event.accepted = true; return }
                if (event.key === Qt.Key_Down) { root.engine.quickSnapNavigate("down", shiftHeld); event.accepted = true; return }
                if (event.key >= Qt.Key_0 && event.key <= Qt.Key_9) {
                    root.engine.quickSnapKey(String(event.key - Qt.Key_0), shiftHeld)
                    event.accepted = true
                    return
                }
                if (event.key >= Qt.Key_A && event.key <= Qt.Key_Z) {
                    root.engine.quickSnapKey(String.fromCharCode(event.key), shiftHeld)
                    event.accepted = true
                    return
                }
            }

            Repeater {
                model: root.quickSnapModel ? root.quickSnapModel.tiles : []
                delegate: Rectangle {
                    x: modelData.x
                    y: modelData.y
                    width: modelData.width
                    height: modelData.height
                    radius: 13
                    color: modelData.highlighted ? Qt.rgba(0.24, 0.68, 0.91, 0.38) : Qt.rgba(0.12, 0.14, 0.18, 0.62)
                    border.width: modelData.highlighted ? 2.5 : 1.5
                    border.color: modelData.highlighted ? Qt.rgba(0.45, 0.80, 0.98, 0.98) : Qt.rgba(0.24, 0.68, 0.91, 0.6)

                    Text {
                        anchors.centerIn: parent
                        text: modelData.keyLabel
                        color: "#ffffff"
                        font.pixelSize: 22
                        font.bold: true
                    }

                    MouseArea {
                        anchors.fill: parent
                        acceptedButtons: Qt.LeftButton | Qt.RightButton
                        onClicked: function(mouse) {
                            if (!root.engine) return
                            if (mouse.button === Qt.RightButton) {
                                root.engine.quickSnapCancel()
                                return
                            }
                            var shiftHeld = (mouse.modifiers & Qt.ShiftModifier) !== 0
                            root.engine.quickSnapSelectTileIndex(modelData.displayIndex, shiftHeld)
                        }
                    }
                }
            }

            Rectangle {
                anchors.horizontalCenter: parent.horizontalCenter
                anchors.bottom: parent.bottom
                anchors.bottomMargin: 18
                width: Math.min(parent.width - 32, qsHudLabel.implicitWidth + 32)
                height: 34
                radius: 17
                color: Qt.rgba(0.08, 0.09, 0.12, 0.92)
                border.width: 1
                border.color: Qt.rgba(0.38, 0.63, 0.92, 0.75)

                Text {
                    id: qsHudLabel
                    anchors.centerIn: parent
                    color: "#ffffff"
                    font.pixelSize: 12
                    text: root.quickSnapModel
                        ? ((root.quickSnapModel.windowAppName ? root.quickSnapModel.windowAppName + "  •  " : "") +
                           root.quickSnapModel.layoutName + "  •  " + root.quickSnapModel.hintText)
                        : ""
                }
            }
        }
    }

    // Translucent Drag-to-Snap Overlay Window
    QtWindow.Window {
        id: overlayWindow
        visible: root.overlayModel !== null
        opacity: root.overlayModel ? root.overlayModel.overlayOpacity : 1.0
        flags: Qt.FramelessWindowHint | Qt.WindowStaysOnTopHint | Qt.WindowTransparentForInput | Qt.BypassWindowManagerHint
        color: "transparent"
        x: root.overlayModel ? root.overlayModel.display.workArea.x : 0
        y: root.overlayModel ? root.overlayModel.display.workArea.y : 0
        width: root.overlayModel ? root.overlayModel.display.workArea.width : 1
        height: root.overlayModel ? root.overlayModel.display.workArea.height : 1

        Repeater {
            model: root.overlayModel ? root.overlayModel.tiles : []
            delegate: Rectangle {
                visible: !modelData.covered
                x: modelData.x
                y: modelData.y
                width: modelData.width
                height: modelData.height
                radius: 13
                color: root.overlayModel && root.overlayModel.isFlashMode ? "transparent" : Qt.rgba(0.12, 0.14, 0.18, 0.56)
                border.width: 1.5
                border.color: root.overlayModel && root.overlayModel.isFlashMode
                    ? Qt.rgba(0.24, 0.68, 0.91, 0.42)
                    : Qt.rgba(0.24, 0.68, 0.91, 0.6)

                Text {
                    visible: !(root.overlayModel && root.overlayModel.isFlashMode)
                    anchors.centerIn: parent
                    text: String(modelData.displayIndex)
                    color: Qt.rgba(1, 1, 1, 0.88)
                    font.pixelSize: 18
                    font.bold: true
                }
            }
        }

        Rectangle {
            visible: root.overlayModel && root.overlayModel.activeZone !== null
            x: visible ? root.overlayModel.activeZone.x : 0
            y: visible ? root.overlayModel.activeZone.y : 0
            width: visible ? root.overlayModel.activeZone.width : 0
            height: visible ? root.overlayModel.activeZone.height : 0
            radius: 14
            color: Qt.rgba(0.24, 0.68, 0.91, 0.34)
            border.width: 2.5
            border.color: Qt.rgba(0.45, 0.80, 0.98, 0.95)

            Rectangle {
                anchors.centerIn: parent
                width: badgeCol.implicitWidth + 28
                height: badgeCol.implicitHeight + 16
                radius: height / 2
                color: Qt.rgba(0.08, 0.10, 0.13, 0.88)
                border.width: 1
                border.color: Qt.rgba(0.45, 0.80, 0.98, 0.7)

                Column {
                    id: badgeCol
                    anchors.centerIn: parent
                    spacing: 2
                    Text {
                        anchors.horizontalCenter: parent.horizontalCenter
                        text: root.overlayModel && root.overlayModel.activeZone ? root.overlayModel.activeZone.title : ""
                        color: "#ffffff"
                        font.pixelSize: 13
                        font.bold: true
                    }
                    Text {
                        anchors.horizontalCenter: parent.horizontalCenter
                        text: root.overlayModel && root.overlayModel.activeZone ? root.overlayModel.activeZone.sizeText : ""
                        color: Qt.rgba(1, 1, 1, 0.74)
                        font.pixelSize: 11
                    }
                }
            }
        }

        // Bottom HUD Pill (Lock badge + Workspace + Layout + Hint)
        Rectangle {
            visible: root.overlayModel !== null && !root.overlayModel.isFlashMode
            anchors.horizontalCenter: parent.horizontalCenter
            anchors.bottom: parent.bottom
            anchors.bottomMargin: 18
            width: Math.min(parent.width - 32, overlayHudLabel.implicitWidth + 32)
            height: 34
            radius: 17
            color: root.overlayModel && root.overlayModel.isSweepSpanning
                ? Qt.rgba(0.12, 0.19, 0.30, 0.92)
                : Qt.rgba(0.08, 0.09, 0.12, 0.88)
            border.width: 1
            border.color: root.overlayModel && root.overlayModel.isSweepSpanning
                ? Qt.rgba(0.38, 0.63, 0.92, 0.95)
                : Qt.rgba(0.38, 0.63, 0.92, 0.55)

            Text {
                id: overlayHudLabel
                anchors.centerIn: parent
                color: Qt.rgba(1, 1, 1, 0.92)
                font.pixelSize: 12
                font.bold: true
                text: {
                    if (!root.overlayModel) return ""
                    var parts = []
                    if (root.overlayModel.isGridLocked) parts.push("Locked")
                    if (root.overlayModel.workspaceName) parts.push(root.overlayModel.workspaceName)
                    parts.push(root.overlayModel.layoutName)
                    parts.push(root.overlayModel.hintText)
                    return parts.join("  •  ")
                }
            }
        }
    }

    // Toast Notification Window
    QtWindow.Window {
        visible: root.toastTitle.length > 0 && root.toastDisplay !== null
        flags: Qt.FramelessWindowHint | Qt.WindowStaysOnTopHint | Qt.WindowTransparentForInput | Qt.BypassWindowManagerHint
        color: "transparent"
        width: 360
        height: 60
        x: root.toastDisplay ? root.toastDisplay.workArea.x + Math.round((root.toastDisplay.workArea.width - width) / 2) : 0
        y: root.toastDisplay ? root.toastDisplay.workArea.y + root.toastDisplay.workArea.height - height - 40 : 0

        Rectangle {
            anchors.fill: parent
            radius: height / 2
            color: Qt.rgba(0.08, 0.10, 0.13, 0.92)
            border.width: 1.5
            border.color: Qt.rgba(0.24, 0.68, 0.91, 0.75)

            Column {
                anchors.centerIn: parent
                spacing: 2
                Text {
                    anchors.horizontalCenter: parent.horizontalCenter
                    text: root.toastTitle
                    color: "#ffffff"
                    font.pixelSize: 14
                    font.bold: true
                }
                Text {
                    visible: root.toastSubtitle.length > 0
                    anchors.horizontalCenter: parent.horizontalCenter
                    text: root.toastSubtitle
                    color: Qt.rgba(1, 1, 1, 0.74)
                    font.pixelSize: 12
                }
            }
        }
    }

    // Interactive Grid Editor Window (full macOS v0.1.6 parity)
    QtWindow.Window {
        id: editorWindow
        visible: root.editorModel !== null
        flags: Qt.FramelessWindowHint | Qt.WindowStaysOnTopHint
        color: Qt.rgba(0.05, 0.06, 0.09, 0.45)
        x: root.editorModel ? root.editorModel.display.workArea.x : 0
        y: root.editorModel ? root.editorModel.display.workArea.y : 0
        width: root.editorModel ? root.editorModel.display.workArea.width : 1
        height: root.editorModel ? root.editorModel.display.workArea.height : 1

        property string activeConfirmKind: "" // "" | "delete" | "resetAll"
        property string activePopoverKind: "" // "" | "presets" | "newTemplate" | "displays" | "dividerMenu"
        property var dividerMenuTarget: null // { axis, index, x, y }

        onVisibleChanged: {
            if (!visible) {
                activeConfirmKind = ""
                activePopoverKind = ""
                dividerMenuTarget = null
            }
        }

        Item {
            id: editorCanvas
            anchors.fill: parent
            focus: true

            Keys.onPressed: function(event) {
                if (!root.engine) return
                var ctrl = (event.modifiers & Qt.ControlModifier) !== 0
                var shift = (event.modifiers & Qt.ShiftModifier) !== 0
                var alt = (event.modifiers & Qt.AltModifier) !== 0

                if (event.key === Qt.Key_Escape) {
                    if (nameField.activeFocus) {
                        editorCanvas.forceActiveFocus()
                        root.engine.editorEndContinuousEdit()
                    } else if (editorWindow.activeConfirmKind !== "") {
                        editorWindow.activeConfirmKind = ""
                    } else if (root.editorModel && root.editorModel.pendingUnsaved) {
                        root.engine.editorCancelPendingAction()
                    } else if (editorWindow.activePopoverKind !== "") {
                        editorWindow.activePopoverKind = ""
                    } else {
                        root.engine.editorRequestClose()
                    }
                    event.accepted = true
                    return
                }

                if (editorWindow.activeConfirmKind !== "" || (root.editorModel && root.editorModel.pendingUnsaved)) {
                    event.accepted = true
                    return
                }

                if (nameField.activeFocus) {
                    if (ctrl && (event.key === Qt.Key_Return || event.key === Qt.Key_Enter)) {
                        root.engine.editorEndContinuousEdit()
                        root.engine.editorSaveAndClose()
                        event.accepted = true
                    }
                    return
                }

                if (ctrl && event.key === Qt.Key_Z) {
                    if (shift) root.engine.editorRedo()
                    else root.engine.editorUndo()
                    event.accepted = true
                    return
                }
                if (ctrl && event.key === Qt.Key_Y) {
                    root.engine.editorRedo()
                    event.accepted = true
                    return
                }
                if (event.key === Qt.Key_Tab || event.key === Qt.Key_Backtab) {
                    root.engine.editorCycleFocusedDivider(shift || event.key === Qt.Key_Backtab ? -1 : 1)
                    event.accepted = true
                    return
                }
                if (event.key === Qt.Key_Left) {
                    root.engine.editorNudgeFocusedDivider("left", alt)
                    event.accepted = true
                    return
                }
                if (event.key === Qt.Key_Right) {
                    root.engine.editorNudgeFocusedDivider("right", alt)
                    event.accepted = true
                    return
                }
                if (event.key === Qt.Key_Up) {
                    root.engine.editorNudgeFocusedDivider("up", alt)
                    event.accepted = true
                    return
                }
                if (event.key === Qt.Key_Down) {
                    root.engine.editorNudgeFocusedDivider("down", alt)
                    event.accepted = true
                    return
                }
                if (event.key === Qt.Key_Delete || event.key === Qt.Key_Backspace) {
                    root.engine.editorRemoveFocusedDivider()
                    event.accepted = true
                    return
                }
                if (event.key === Qt.Key_Return || event.key === Qt.Key_Enter) {
                    root.engine.editorSaveAndClose()
                    event.accepted = true
                }
            }

            // Tiles with Percentage Labels & Adjacent-Divider Highlighting
            Repeater {
                model: root.editorModel ? root.editorModel.tiles : []
                delegate: Rectangle {
                    x: modelData.rect.x
                    y: modelData.rect.y
                    width: modelData.rect.width
                    height: modelData.rect.height
                    radius: 12
                    color: modelData.isAdjacent ? Qt.rgba(0.21, 0.52, 0.89, 0.34) : Qt.rgba(0.11, 0.13, 0.18, 0.64)
                    border.width: modelData.isAdjacent ? 2 : 1.5
                    border.color: modelData.isAdjacent ? Qt.rgba(0.60, 0.76, 0.95, 0.98) : Qt.rgba(0.38, 0.63, 0.92, 0.72)

                    Column {
                        anchors.centerIn: parent
                        spacing: 4
                        Text {
                            anchors.horizontalCenter: parent.horizontalCenter
                            text: modelData.title
                            color: "#ffffff"
                            font.pixelSize: 14
                            font.bold: true
                        }
                        Text {
                            anchors.horizontalCenter: parent.horizontalCenter
                            text: modelData.widthPct + "% × " + modelData.heightPct + "%"
                            color: "#99c1f1"
                            font.pixelSize: 12
                            font.bold: true
                        }
                        Text {
                            anchors.horizontalCenter: parent.horizontalCenter
                            text: Math.round(modelData.rect.width) + " × " + Math.round(modelData.rect.height) + " px"
                            color: Qt.rgba(1, 1, 1, 0.72)
                            font.pixelSize: 11
                        }
                        Row {
                            visible: root.editorModel && root.editorModel.isMosaic && modelData.leafID !== null
                            anchors.horizontalCenter: parent.horizontalCenter
                            spacing: 6
                            Button {
                                text: "Split |"
                                onClicked: root.engine.editorSplitTile(modelData.leafID, "column")
                                ToolTip.visible: hovered
                                ToolTip.delay: 320
                                ToolTip.text: "Split tile into left and right columns"
                            }
                            Button {
                                text: "Split —"
                                onClicked: root.engine.editorSplitTile(modelData.leafID, "row")
                                ToolTip.visible: hovered
                                ToolTip.delay: 320
                                ToolTip.text: "Split tile into top and bottom rows"
                            }
                            Button {
                                visible: root.editorModel && root.editorModel.tiles.length > 1
                                text: "Merge ×"
                                onClicked: root.engine.editorRemoveTile(modelData.leafID)
                                ToolTip.visible: hovered
                                ToolTip.delay: 320
                                ToolTip.text: "Remove tile and expand adjacent tile"
                            }
                        }
                    }
                }
            }

            // 5% Shift Snap Ruler Guides
            Repeater {
                model: root.editorModel ? root.editorModel.snapRulerTicks : []
                delegate: Rectangle {
                    x: modelData.x
                    y: modelData.y
                    width: modelData.width
                    height: modelData.height
                    color: modelData.isMajor ? Qt.rgba(0.60, 0.76, 0.95, 0.75) : Qt.rgba(0.38, 0.63, 0.92, 0.32)
                }
            }

            // Draggable & Keyboard-Focusable Dividers (with Right-Click Context Actions)
            Repeater {
                model: root.editorModel ? root.editorModel.dividers : []
                delegate: Rectangle {
                    x: modelData.x
                    y: modelData.y
                    width: modelData.width
                    height: modelData.height
                    radius: 4
                    color: dragArea.pressed || dragArea.containsMouse || modelData.isDragging || modelData.isFocused
                        ? "#99c1f1"
                        : Qt.rgba(0.38, 0.63, 0.92, 0.78)

                    MouseArea {
                        id: dragArea
                        anchors.fill: parent
                        hoverEnabled: true
                        acceptedButtons: Qt.LeftButton | Qt.RightButton
                        cursorShape: modelData.axis === "column" ? Qt.SplitHCursor : Qt.SplitVCursor
                        onPressed: function(mouse) {
                            editorCanvas.forceActiveFocus()
                            if (mouse.button === Qt.RightButton) {
                                var pt = mapToItem(editorWindow.contentItem, mouse.x, mouse.y)
                                editorWindow.dividerMenuTarget = {
                                    kind: modelData.kind,
                                    axis: modelData.axis,
                                    index: modelData.index,
                                    x: pt.x,
                                    y: pt.y
                                }
                                editorWindow.activePopoverKind = "dividerMenu"
                                return
                            }
                            editorWindow.activePopoverKind = ""
                        }
                        onPositionChanged: function(mouse) {
                            if (!(pressedButtons & Qt.LeftButton)) return
                            var globalPt = mapToItem(editorWindow.contentItem, mouse.x, mouse.y)
                            var snap = (mouse.modifiers & Qt.ShiftModifier) !== 0
                            root.engine.editorDragDivider(modelData, globalPt.x, globalPt.y, snap)
                        }
                        onReleased: function(mouse) {
                            if (mouse.button === Qt.LeftButton) {
                                root.engine.editorEndDividerDrag()
                            }
                        }
                    }
                }
            }

            // Live Divider Drag Percentage Readout Pill
            Rectangle {
                visible: root.editorModel && root.editorModel.activeReadout !== null
                x: visible ? Math.max(16, Math.min(parent.width - width - 16, root.editorModel.activeReadout.x - width / 2)) : 0
                y: visible ? Math.max(16, Math.min(parent.height - height - 16, root.editorModel.activeReadout.y)) : 0
                width: readoutLabel.implicitWidth + 24
                height: 30
                radius: 15
                color: Qt.rgba(0.06, 0.08, 0.11, 0.95)
                border.width: 1.5
                border.color: Qt.rgba(0.38, 0.63, 0.92, 0.92)
                z: 20

                Text {
                    id: readoutLabel
                    anchors.centerIn: parent
                    color: "#ffffff"
                    font.pixelSize: 12
                    font.bold: true
                    text: root.editorModel && root.editorModel.activeReadout ? root.editorModel.activeReadout.text : ""
                }
            }

            // Floating 2-Row HUD Toolbar (Top or Bottom Anchor)
            Rectangle {
                id: hudBar
                anchors.horizontalCenter: parent.horizontalCenter
                y: root.editorModel && root.editorModel.hudAtTop ? 18 : Math.max(16, parent.height - height - 18)
                width: Math.min(parent.width - 32, Math.max(hudRow1.implicitWidth, hudRow2.implicitWidth) + 32)
                height: hudCol.implicitHeight + 20
                radius: 16
                color: Qt.rgba(0.08, 0.10, 0.13, 0.95)
                border.width: 1
                border.color: Qt.rgba(1, 1, 1, 0.18)

                ColumnLayout {
                    id: hudCol
                    anchors.centerIn: parent
                    spacing: 6

                    RowLayout {
                        id: hudRow1
                        Layout.alignment: Qt.AlignHCenter
                        spacing: 6

                        Button {
                            text: root.editorModel ? (root.editorModel.layout.name + " (" + root.editorModel.summaryLabel + ") ▾") : ""
                            onClicked: editorWindow.activePopoverKind = editorWindow.activePopoverKind === "presets" ? "" : "presets"
                            ToolTip.visible: hovered
                            ToolTip.delay: 320
                            ToolTip.text: "Switch between Default and Custom grid presets"
                        }

                        TextField {
                            id: nameField
                            Layout.preferredWidth: 150
                            placeholderText: "Layout Name"
                            text: root.editorModel ? root.editorModel.layout.name : ""
                            onTextEdited: root.engine.editorSetName(text, true)
                            onEditingFinished: {
                                root.engine.editorEndContinuousEdit()
                                editorCanvas.forceActiveFocus()
                            }
                            ToolTip.visible: hovered
                            ToolTip.delay: 320
                            ToolTip.text: "Rename the current grid layout"
                        }

                        Button {
                            visible: root.editorModel && root.editorModel.displays.length > 1
                            text: {
                                if (!root.editorModel) return ""
                                for (var i = 0; i < root.editorModel.displays.length; i++) {
                                    if (root.editorModel.displays[i].id === root.editorModel.display.id) {
                                        return root.editorModel.displays[i].label + " ▾"
                                    }
                                }
                                return root.editorModel.display.name + " ▾"
                            }
                            onClicked: editorWindow.activePopoverKind = editorWindow.activePopoverKind === "displays" ? "" : "displays"
                            ToolTip.visible: hovered
                            ToolTip.delay: 320
                            ToolTip.text: "Switch monitor being edited"
                        }

                        Button {
                            text: "New ▾"
                            onClicked: editorWindow.activePopoverKind = editorWindow.activePopoverKind === "newTemplate" ? "" : "newTemplate"
                            ToolTip.visible: hovered
                            ToolTip.delay: 320
                            ToolTip.text: "Create a new Custom grid from a starter template"
                        }

                        Button {
                            text: "Duplicate"
                            onClicked: {
                                editorWindow.activePopoverKind = ""
                                root.engine.editorDuplicatePreset()
                            }
                            ToolTip.visible: hovered
                            ToolTip.delay: 320
                            ToolTip.text: "Duplicate the current grid as a new Custom grid"
                        }

                        Button {
                            text: "Delete"
                            enabled: root.editorModel && root.editorModel.canDeleteCurrentLayout
                            onClicked: {
                                editorWindow.activePopoverKind = ""
                                editorWindow.activeConfirmKind = "delete"
                            }
                            ToolTip.visible: hovered
                            ToolTip.delay: 320
                            ToolTip.text: enabled ? "Delete the current grid layout" : "Cannot delete the last remaining grid"
                        }

                        Button {
                            text: "Reset All"
                            onClicked: {
                                editorWindow.activePopoverKind = ""
                                editorWindow.activeConfirmKind = "resetAll"
                            }
                            ToolTip.visible: hovered
                            ToolTip.delay: 320
                            ToolTip.text: "Restore all factory default grids and remove custom grids (keeps preferences)"
                        }

                        Button {
                            text: "↶ Undo"
                            enabled: root.editorModel && root.editorModel.canUndo
                            onClicked: root.engine.editorUndo()
                            ToolTip.visible: hovered
                            ToolTip.delay: 320
                            ToolTip.text: enabled ? "Undo last grid edit (Ctrl+Z)" : "Nothing to undo"
                        }

                        Button {
                            text: "↷ Redo"
                            enabled: root.editorModel && root.editorModel.canRedo
                            onClicked: root.engine.editorRedo()
                            ToolTip.visible: hovered
                            ToolTip.delay: 320
                            ToolTip.text: enabled ? "Redo undone edit (Ctrl+Shift+Z)" : "Nothing to redo"
                        }

                        Button {
                            text: root.editorModel && root.editorModel.hudAtTop ? "↓ Bottom" : "↑ Top"
                            onClicked: {
                                editorWindow.activePopoverKind = ""
                                root.engine.editorToggleHudPosition()
                            }
                            ToolTip.visible: hovered
                            ToolTip.delay: 320
                            ToolTip.text: root.editorModel && root.editorModel.hudAtTop
                                ? "Move toolbar to bottom of screen"
                                : "Move toolbar to top of screen"
                        }

                        Rectangle {
                            visible: root.editorModel && root.editorModel.hasUnsavedChanges
                            radius: 999
                            color: Qt.rgba(0.96, 0.76, 0.07, 0.22)
                            border.width: 1
                            border.color: Qt.rgba(0.96, 0.76, 0.07, 0.65)
                            implicitWidth: dirtyLbl.implicitWidth + 14
                            implicitHeight: 22
                            Text {
                                id: dirtyLbl
                                anchors.centerIn: parent
                                text: root.editorModel && root.editorModel.willForkDefaultOnSave ? "Will save as Custom" : "Unsaved"
                                color: "#f9f06b"
                                font.pixelSize: 11
                                font.bold: true
                            }
                        }
                    }

                    RowLayout {
                        id: hudRow2
                        Layout.alignment: Qt.AlignHCenter
                        spacing: 6

                        Button {
                            visible: root.editorModel && !root.editorModel.isMosaic
                            text: "+ Col"
                            onClicked: root.engine.editorAddTrack("column")
                            ToolTip.visible: hovered
                            ToolTip.delay: 320
                            ToolTip.text: "Add a column"
                        }
                        Button {
                            visible: root.editorModel && !root.editorModel.isMosaic
                            text: "− Col"
                            onClicked: root.engine.editorRemoveTrack("column")
                            ToolTip.visible: hovered
                            ToolTip.delay: 320
                            ToolTip.text: "Remove a column"
                        }
                        Button {
                            visible: root.editorModel && !root.editorModel.isMosaic
                            text: "+ Row"
                            onClicked: root.engine.editorAddTrack("row")
                            ToolTip.visible: hovered
                            ToolTip.delay: 320
                            ToolTip.text: "Add a row"
                        }
                        Button {
                            visible: root.editorModel && !root.editorModel.isMosaic
                            text: "− Row"
                            onClicked: root.engine.editorRemoveTrack("row")
                            ToolTip.visible: hovered
                            ToolTip.delay: 320
                            ToolTip.text: "Remove a row"
                        }
                        Button {
                            visible: root.editorModel && !root.editorModel.isMosaic
                            text: "Make Dynamic"
                            onClicked: root.engine.editorConvertToMosaic()
                            ToolTip.visible: hovered
                            ToolTip.delay: 320
                            ToolTip.text: "Convert this regular grid into a Dynamic Mosaic bento grid"
                        }
                        Button {
                            text: "Equalize"
                            onClicked: root.engine.editorEqualize()
                            ToolTip.visible: hovered
                            ToolTip.delay: 320
                            ToolTip.text: "Reset tracks or mosaic splits to equal proportions"
                        }
                        Button {
                            text: "Gap −"
                            onClicked: root.engine.editorAdjustGap(-2)
                            ToolTip.visible: hovered
                            ToolTip.delay: 320
                            ToolTip.text: "Decrease space between adjacent snapped windows"
                        }
                        Text {
                            text: root.editorModel ? ("Gap " + Math.round(root.editorModel.layout.cellGap) + "px") : ""
                            color: "#ffffff"
                            font.pixelSize: 12
                        }
                        Button {
                            text: "Gap +"
                            onClicked: root.engine.editorAdjustGap(2)
                            ToolTip.visible: hovered
                            ToolTip.delay: 320
                            ToolTip.text: "Increase space between adjacent snapped windows"
                        }
                        Button {
                            text: "Margin −"
                            onClicked: root.engine.editorAdjustMargin(-2)
                            ToolTip.visible: hovered
                            ToolTip.delay: 320
                            ToolTip.text: "Decrease margin between the grid and screen edges"
                        }
                        Text {
                            text: root.editorModel ? ("Margin " + Math.round(root.editorModel.layout.outerMargin) + "px") : ""
                            color: "#ffffff"
                            font.pixelSize: 12
                        }
                        Button {
                            text: "Margin +"
                            onClicked: root.engine.editorAdjustMargin(2)
                            ToolTip.visible: hovered
                            ToolTip.delay: 320
                            ToolTip.text: "Increase margin between the grid and screen edges"
                        }
                        Button {
                            text: "Cancel"
                            onClicked: root.engine.editorRequestClose()
                            ToolTip.visible: hovered
                            ToolTip.delay: 320
                            ToolTip.text: root.editorModel && root.editorModel.hasUnsavedChanges
                                ? "Close editor (prompts to save or discard unsaved changes, Esc)"
                                : "Close editor (Esc)"
                        }
                        Button {
                            text: "Save & Apply"
                            highlighted: true
                            onClicked: root.engine.editorSaveAndClose()
                            ToolTip.visible: hovered
                            ToolTip.delay: 320
                            ToolTip.text: root.editorModel && root.editorModel.willForkDefaultOnSave
                                ? "Save as a new Custom grid and apply (Enter)"
                                : "Save changes and apply this grid (Enter)"
                        }
                    }

                    Text {
                        Layout.alignment: Qt.AlignHCenter
                        text: "Drag or Tab + Arrows (Alt = 1%, Del = remove) on dividers • Shift = 5% snap • Ctrl+Z undo • Ctrl+Shift+Z redo • Enter save"
                        color: Qt.rgba(1, 1, 1, 0.62)
                        font.pixelSize: 11
                    }
                }
            }

            // Popover Card (Default/Custom Preset Picker, New Template Picker, Display Switcher, Divider Context Menu)
            Rectangle {
                visible: editorWindow.activePopoverKind !== "" && root.editorModel !== null
                x: {
                    if (editorWindow.activePopoverKind === "dividerMenu" && editorWindow.dividerMenuTarget) {
                        return Math.max(16, Math.min(parent.width - width - 16, editorWindow.dividerMenuTarget.x))
                    }
                    return Math.round((parent.width - width) / 2)
                }
                y: {
                    if (editorWindow.activePopoverKind === "dividerMenu" && editorWindow.dividerMenuTarget) {
                        return Math.max(16, Math.min(parent.height - height - 16, editorWindow.dividerMenuTarget.y))
                    }
                    if (root.editorModel && root.editorModel.hudAtTop) {
                        return hudBar.y + hudBar.height + 10
                    }
                    return Math.max(24, hudBar.y - height - 10)
                }
                width: 320
                height: popoverCol.implicitHeight + 16
                radius: 12
                color: Qt.rgba(0.08, 0.10, 0.14, 0.97)
                border.width: 1
                border.color: Qt.rgba(1, 1, 1, 0.2)
                z: 30

                ColumnLayout {
                    id: popoverCol
                    anchors.fill: parent
                    anchors.margins: 8
                    spacing: 4

                    // Default & Custom Preset Picker
                    Label {
                        visible: editorWindow.activePopoverKind === "presets" && root.editorModel && root.editorModel.defaultLayouts.length > 0
                        text: "DEFAULT"
                        color: Qt.rgba(1, 1, 1, 0.55)
                        font.pixelSize: 11
                        font.bold: true
                    }
                    Repeater {
                        model: editorWindow.activePopoverKind === "presets" && root.editorModel ? root.editorModel.defaultLayouts : []
                        delegate: Button {
                            Layout.fillWidth: true
                            flat: true
                            text: (root.editorModel && modelData.id === root.editorModel.layout.id ? "✓ " : "   ") + modelData.name + " (" + modelData.summaryLabel + ")"
                            onClicked: {
                                editorWindow.activePopoverKind = ""
                                root.engine.editorSelectPreset(modelData.id)
                            }
                        }
                    }

                    Label {
                        visible: editorWindow.activePopoverKind === "presets" && root.editorModel && root.editorModel.customLayouts.length > 0
                        text: "CUSTOM"
                        color: Qt.rgba(1, 1, 1, 0.55)
                        font.pixelSize: 11
                        font.bold: true
                    }
                    Repeater {
                        model: editorWindow.activePopoverKind === "presets" && root.editorModel ? root.editorModel.customLayouts : []
                        delegate: Button {
                            Layout.fillWidth: true
                            flat: true
                            text: (root.editorModel && modelData.id === root.editorModel.layout.id ? "✓ " : "   ") + modelData.name + " (" + modelData.summaryLabel + ")"
                            onClicked: {
                                editorWindow.activePopoverKind = ""
                                root.engine.editorSelectPreset(modelData.id)
                            }
                        }
                    }

                    // New Template Picker
                    Label {
                        visible: editorWindow.activePopoverKind === "newTemplate"
                        text: "NEW GRID TEMPLATE"
                        color: Qt.rgba(1, 1, 1, 0.55)
                        font.pixelSize: 11
                        font.bold: true
                    }
                    Repeater {
                        model: editorWindow.activePopoverKind === "newTemplate" && root.editorModel ? root.editorModel.templates : []
                        delegate: Button {
                            Layout.fillWidth: true
                            flat: true
                            text: modelData.label
                            onClicked: {
                                editorWindow.activePopoverKind = ""
                                root.engine.editorCreateNewPreset(modelData.id)
                            }
                        }
                    }

                    // Display Picker
                    Label {
                        visible: editorWindow.activePopoverKind === "displays"
                        text: "MONITORS"
                        color: Qt.rgba(1, 1, 1, 0.55)
                        font.pixelSize: 11
                        font.bold: true
                    }
                    Repeater {
                        model: editorWindow.activePopoverKind === "displays" && root.editorModel ? root.editorModel.displays : []
                        delegate: Button {
                            Layout.fillWidth: true
                            flat: true
                            text: (root.editorModel && modelData.id === root.editorModel.display.id ? "✓ " : "   ") + modelData.label
                            onClicked: {
                                editorWindow.activePopoverKind = ""
                                root.engine.editorSelectDisplay(modelData.id)
                            }
                        }
                    }

                    // Divider Right-Click Context Menu
                    Label {
                        visible: editorWindow.activePopoverKind === "dividerMenu" && editorWindow.dividerMenuTarget !== null
                        text: editorWindow.dividerMenuTarget && editorWindow.dividerMenuTarget.kind === "regular"
                            ? (editorWindow.dividerMenuTarget.axis === "column" ? "COLUMN DIVIDER" : "ROW DIVIDER")
                            : "MOSAIC SPLIT"
                        color: Qt.rgba(1, 1, 1, 0.55)
                        font.pixelSize: 11
                        font.bold: true
                    }
                    Button {
                        visible: editorWindow.activePopoverKind === "dividerMenu" && editorWindow.dividerMenuTarget && editorWindow.dividerMenuTarget.kind === "regular"
                        Layout.fillWidth: true
                        flat: true
                        text: editorWindow.dividerMenuTarget && editorWindow.dividerMenuTarget.axis === "column"
                            ? "Remove Column Divider"
                            : "Remove Row Divider"
                        onClicked: {
                            var t = editorWindow.dividerMenuTarget
                            editorWindow.activePopoverKind = ""
                            if (t) root.engine.editorRemoveDivider(t.axis, t.index)
                        }
                    }
                    Button {
                        visible: editorWindow.activePopoverKind === "dividerMenu" && editorWindow.dividerMenuTarget && editorWindow.dividerMenuTarget.kind === "regular"
                        Layout.fillWidth: true
                        flat: true
                        text: editorWindow.dividerMenuTarget && editorWindow.dividerMenuTarget.axis === "column"
                            ? "Equalize Columns"
                            : "Equalize Rows"
                        onClicked: {
                            var t = editorWindow.dividerMenuTarget
                            editorWindow.activePopoverKind = ""
                            if (t) root.engine.editorEqualizeAxis(t.axis)
                        }
                    }
                    Button {
                        visible: editorWindow.activePopoverKind === "dividerMenu" && editorWindow.dividerMenuTarget && editorWindow.dividerMenuTarget.kind === "mosaic"
                        Layout.fillWidth: true
                        flat: true
                        text: "Equalize All Splits"
                        onClicked: {
                            editorWindow.activePopoverKind = ""
                            root.engine.editorEqualize()
                        }
                    }
                }
            }

            // Modal Confirmation Overlay (Unsaved Changes, Delete, Reset All Grids)
            Rectangle {
                visible: editorWindow.activeConfirmKind !== "" || (root.editorModel && root.editorModel.pendingUnsaved !== null)
                anchors.fill: parent
                color: Qt.rgba(0.03, 0.04, 0.06, 0.65)
                z: 50

                MouseArea { anchors.fill: parent }

                Rectangle {
                    anchors.centerIn: parent
                    width: Math.min(parent.width - 48, 460)
                    height: modalCol.implicitHeight + 40
                    radius: 16
                    color: Qt.rgba(0.09, 0.11, 0.15, 0.98)
                    border.width: 1
                    border.color: Qt.rgba(1, 1, 1, 0.22)

                    ColumnLayout {
                        id: modalCol
                        anchors.fill: parent
                        anchors.margins: 20
                        spacing: 12

                        Text {
                            Layout.fillWidth: true
                            wrapMode: Text.WordWrap
                            color: "#ffffff"
                            font.pixelSize: 15
                            font.bold: true
                            text: {
                                if (root.editorModel && root.editorModel.pendingUnsaved) {
                                    return root.editorModel.pendingUnsaved.title
                                }
                                if (editorWindow.activeConfirmKind === "delete") {
                                    var name = root.editorModel ? root.editorModel.layout.name : ""
                                    return name ? ("Delete “" + name + "”?") : "Delete Grid?"
                                }
                                if (editorWindow.activeConfirmKind === "resetAll") {
                                    return "Reset All Grids to Defaults?"
                                }
                                return ""
                            }
                        }

                        Text {
                            Layout.fillWidth: true
                            wrapMode: Text.WordWrap
                            color: Qt.rgba(1, 1, 1, 0.78)
                            font.pixelSize: 12
                            text: {
                                if (root.editorModel && root.editorModel.pendingUnsaved) {
                                    return root.editorModel.pendingUnsaved.message
                                }
                                if (editorWindow.activeConfirmKind === "delete") {
                                    return "This grid layout will be permanently deleted. Monitors or workspaces using it will revert to the default grid."
                                }
                                if (editorWindow.activeConfirmKind === "resetAll") {
                                    return "This will remove all custom grids, restore all default grids to their factory layouts, and reset monitor and workspace grid assignments. Your preferences will not be affected."
                                }
                                return ""
                            }
                        }

                        RowLayout {
                            Layout.alignment: Qt.AlignRight
                            spacing: 8

                            Button {
                                text: "Cancel"
                                onClicked: {
                                    if (root.editorModel && root.editorModel.pendingUnsaved) {
                                        root.engine.editorCancelPendingAction()
                                    } else {
                                        editorWindow.activeConfirmKind = ""
                                    }
                                }
                            }

                            Button {
                                visible: root.editorModel && root.editorModel.pendingUnsaved !== null
                                text: root.editorModel && root.editorModel.pendingUnsaved ? root.editorModel.pendingUnsaved.discardButtonTitle : ""
                                onClicked: root.engine.editorConfirmPendingAction(false)
                            }

                            Button {
                                visible: root.editorModel && root.editorModel.pendingUnsaved !== null
                                highlighted: true
                                text: root.editorModel && root.editorModel.pendingUnsaved ? root.editorModel.pendingUnsaved.saveButtonTitle : ""
                                onClicked: root.engine.editorConfirmPendingAction(true)
                            }

                            Button {
                                visible: editorWindow.activeConfirmKind === "delete"
                                highlighted: true
                                text: "Delete"
                                onClicked: {
                                    editorWindow.activeConfirmKind = ""
                                    root.engine.editorDeletePreset()
                                }
                            }

                            Button {
                                visible: editorWindow.activeConfirmKind === "resetAll"
                                highlighted: true
                                text: "Reset All Grids"
                                onClicked: {
                                    editorWindow.activeConfirmKind = ""
                                    root.engine.editorResetAllLayouts()
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

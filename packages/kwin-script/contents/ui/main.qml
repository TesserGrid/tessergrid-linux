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
    property var windowMap: ({})
    property var overlayModel: null
    property var editorModel: null
    property string toastTitle: ""
    property string toastSubtitle: ""
    property var toastDisplay: null
    property var activeMoveWindow: null
    property var activeResizeWindow: null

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
            isResizable: Boolean(win.resizeable)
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
                engine.endMoveDrag(currentModifiers())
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
    }

    function syncConfig() {
        if (!engine) return
        engine.applyKConfigOverrides({
            enableDragToSnap: KWin.readConfig("enableDragToSnap", true),
            dragTrigger: String(KWin.readConfig("dragTrigger", "shift")),
            enableDividerAutoSpan: KWin.readConfig("enableDividerAutoSpan", true),
            dividerSpanThreshold: Number(KWin.readConfig("dividerSpanThreshold", 24)),
            enableLinkedWindowResizing: KWin.readConfig("enableLinkedWindowResizing", true),
            lockGridLayout: KWin.readConfig("lockGridLayout", false),
            excludedAppIdentifiers: String(KWin.readConfig("excludedAppIdentifiers", ""))
        })
    }

    Component.onCompleted: {
        var savedJson = String(KWin.readConfig("workspaceStateJson", ""))
        engine = TesserGrid.createKWinEngine(savedJson, {
            getDisplays: readDisplays,
            getActiveWorkspace: readActiveWorkspace,
            getFocusedWindow: function() { return managedFromKWin(Workspace.activeWindow) },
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
            saveWorkspaceStateJson: function(_json) {
                // Layouts & runtime state stay live in-memory; KConfig updates via config UI.
            },
            onOverlayChanged: function(model) {
                overlayModel = model
                if (model && !activeMoveWindow) {
                    snapFlashTimer.restart()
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

        // Attach to existing & future windows
        var existing = Workspace.windows || []
        for (var j = 0; j < existing.length; j++) {
            connectWindow(existing[j])
        }
        Workspace.windowAdded.connect(connectWindow)
        Options.configChanged.connect(syncConfig)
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

    // Translucent Drag-to-Snap Overlay Window
    QtWindow.Window {
        id: overlayWindow
        visible: root.overlayModel !== null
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
                color: Qt.rgba(0.12, 0.14, 0.18, 0.56)
                border.width: 1.5
                border.color: Qt.rgba(0.24, 0.68, 0.91, 0.6)

                Text {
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

    // Interactive Grid Editor Window
    QtWindow.Window {
        id: editorWindow
        visible: root.editorModel !== null
        flags: Qt.FramelessWindowHint | Qt.WindowStaysOnTopHint
        color: Qt.rgba(0.05, 0.06, 0.09, 0.45)
        x: root.editorModel ? root.editorModel.display.workArea.x : 0
        y: root.editorModel ? root.editorModel.display.workArea.y : 0
        width: root.editorModel ? root.editorModel.display.workArea.width : 1
        height: root.editorModel ? root.editorModel.display.workArea.height : 1

        Item {
            anchors.fill: parent
            focus: true
            Keys.onEscapePressed: root.engine.editorClose()
            Keys.onReturnPressed: root.engine.editorSaveAndClose()

            Repeater {
                model: root.editorModel ? root.editorModel.tiles : []
                delegate: Rectangle {
                    x: modelData.rect.x
                    y: modelData.rect.y
                    width: modelData.rect.width
                    height: modelData.rect.height
                    radius: 12
                    color: Qt.rgba(0.11, 0.13, 0.18, 0.64)
                    border.width: 1.5
                    border.color: Qt.rgba(0.38, 0.63, 0.92, 0.72)

                    Column {
                        anchors.centerIn: parent
                        spacing: 8
                        Text {
                            anchors.horizontalCenter: parent.horizontalCenter
                            text: "#" + modelData.displayIndex + " (" + Math.round(modelData.rect.width) + "×" + Math.round(modelData.rect.height) + ")"
                            color: "#ffffff"
                            font.pixelSize: 15
                            font.bold: true
                        }
                        Row {
                            visible: root.editorModel && root.editorModel.isMosaic && modelData.leafID !== null
                            anchors.horizontalCenter: parent.horizontalCenter
                            spacing: 6
                            Button { text: "Split |"; onClicked: root.engine.editorSplitTile(modelData.leafID, "column") }
                            Button { text: "Split —"; onClicked: root.engine.editorSplitTile(modelData.leafID, "row") }
                            Button {
                                visible: root.editorModel && root.editorModel.tiles.length > 1
                                text: "Merge ×"
                                onClicked: root.engine.editorRemoveTile(modelData.leafID)
                            }
                        }
                    }
                }
            }

            Repeater {
                model: root.editorModel ? root.editorModel.dividers : []
                delegate: Rectangle {
                    x: modelData.x
                    y: modelData.y
                    width: modelData.width
                    height: modelData.height
                    radius: 4
                    color: dragArea.pressed || dragArea.containsMouse ? "#99c1f1" : Qt.rgba(0.38, 0.63, 0.92, 0.78)

                    MouseArea {
                        id: dragArea
                        anchors.fill: parent
                        hoverEnabled: true
                        cursorShape: modelData.axis === "column" ? Qt.SplitHCursor : Qt.SplitVCursor
                        onPositionChanged: function(mouse) {
                            if (!pressed) return
                            var globalPt = mapToItem(editorWindow.contentItem, mouse.x, mouse.y)
                            var snap = (mouse.modifiers & Qt.ShiftModifier) !== 0
                            root.engine.editorDragDivider(modelData, globalPt.x, globalPt.y, snap)
                        }
                    }
                }
            }

            Rectangle {
                anchors.horizontalCenter: parent.horizontalCenter
                anchors.bottom: parent.bottom
                anchors.bottomMargin: 20
                width: Math.min(parent.width - 32, hudRow.implicitWidth + 28)
                height: 50
                radius: 14
                color: Qt.rgba(0.08, 0.10, 0.13, 0.94)
                border.width: 1
                border.color: Qt.rgba(1, 1, 1, 0.18)

                RowLayout {
                    id: hudRow
                    anchors.centerIn: parent
                    spacing: 8
                    Text {
                        text: root.editorModel ? (root.editorModel.layout.name + " (" + root.editorModel.summaryLabel + ")") : ""
                        color: "#ffffff"
                        font.bold: true
                    }
                    Button { visible: root.editorModel && !root.editorModel.isMosaic; text: "+ Col"; onClicked: root.engine.editorAddTrack("column") }
                    Button { visible: root.editorModel && !root.editorModel.isMosaic; text: "− Col"; onClicked: root.engine.editorRemoveTrack("column") }
                    Button { visible: root.editorModel && !root.editorModel.isMosaic; text: "+ Row"; onClicked: root.engine.editorAddTrack("row") }
                    Button { visible: root.editorModel && !root.editorModel.isMosaic; text: "− Row"; onClicked: root.engine.editorRemoveTrack("row") }
                    Button { visible: root.editorModel && !root.editorModel.isMosaic; text: "Mosaic"; onClicked: root.engine.editorConvertToMosaic() }
                    Button { text: "Equalize"; onClicked: root.engine.editorEqualize() }
                    Button { text: "Gap −"; onClicked: root.engine.editorAdjustGap(-2) }
                    Button { text: "Gap +"; onClicked: root.engine.editorAdjustGap(2) }
                    Button { text: "Cancel"; onClicked: root.engine.editorClose() }
                    Button { text: "Save & Apply"; highlighted: true; onClicked: root.engine.editorSaveAndClose() }
                }
            }
        }
    }
}

import QtQuick
import QtQuick.Layouts
import QtQuick.Controls as Controls
import qs.Commons
import qs.Commons as Commons
import qs.Ui

ColumnLayout {
  id: form
  property string phase: "idle"
  property string output: ""
  property string message: ""
  property bool busy: false
  property alias input: field
  signal submit(string text)
  signal microphone()
  signal cancel()
  spacing: Style.spacing.rowGap
  Keys.onEscapePressed: form.cancel()

  Translations { id: strings; directory: Qt.resolvedUrl("i18n") }

  component Caption: Text {
    textFormat: Text.PlainText
    color: Commons.Color.popups.text
    font.family: Style.font.family
    font.pixelSize: Style.font.subtitle
    wrapMode: Text.Wrap
    Layout.fillWidth: true
  }

  RowLayout {
    spacing: Style.spacing.controlGap
    Caption {
      text: "Opensky · " + form.output
      font.bold: true
      font.pixelSize: Style.font.title
    }
    Caption {
      text: strings.t(form.phase)
      horizontalAlignment: Text.AlignRight
      Accessible.role: Accessible.StaticText
      Accessible.name: text
    }
  }

  RowLayout {
    spacing: Style.spacing.controlGap
    TextField {
      id: field
      Layout.fillWidth: true
      maximumLength: 5000
      font.pixelSize: Style.font.subtitle
      foreground: Commons.Color.popups.text
      placeholderText: strings.t("placeholder")
      Accessible.name: placeholderText
      readOnly: form.busy
      onAccepted: if (!form.busy && text.trim()) form.submit(text)
    }
    Button {
      focusable: true
      bordered: true
      enabled: !form.busy || form.phase === "listening"
      active: form.phase === "listening"
      iconText: active ? "󰓛" : "󰍬"
      tooltipText: strings.t(active ? "finish" : "voice")
      Accessible.role: Accessible.Button
      Accessible.name: tooltipText
      onClicked: form.microphone()
    }
    Button {
      visible: form.busy
      focusable: true
      text: strings.t("stop")
      fontSize: Style.font.subtitle
      Accessible.role: Accessible.Button
      Accessible.name: text
      onClicked: form.cancel()
    }
  }

  Controls.ScrollView {
    Layout.fillWidth: true
    visible: form.message.length > 0
    Layout.preferredHeight: Math.min(reply.implicitHeight, Style.spacing.searchablePopupMinHeight)
    clip: true
    contentWidth: availableWidth
    Controls.ScrollBar.horizontal.policy: Controls.ScrollBar.AlwaysOff
    TextEdit {
      id: reply
      width: parent.width
      text: form.message
      textFormat: TextEdit.PlainText
      color: Commons.Color.popups.text
      font.family: Style.font.family
      font.pixelSize: Style.font.subtitle
      readOnly: true
      selectByMouse: true
      wrapMode: TextEdit.Wrap
      onTextChanged: cursorPosition = 0
    }
  }
  Caption { text: strings.t("local") }
}

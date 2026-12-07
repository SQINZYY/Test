// Opera zeigt das Panel über "sidebar_action" in der Seitenleiste an.
// Chrome/Edge nutzen die Side-Panel-API. Wo es keine gibt, öffnet ein Klick
// auf das Symbol in der Symbolleiste den Spiegel in einem eigenen Fenster.

const hasSidePanel = Boolean(chrome.sidePanel && chrome.sidePanel.setPanelBehavior);

if (hasSidePanel) {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
} else {
  chrome.action.onClicked.addListener(() => {
    chrome.windows.create({
      url: chrome.runtime.getURL("panel.html?fenster=1"),
      type: "popup",
      width: 420,
      height: 880,
    });
  });
}

const $ = id => document.getElementById(id);
const invoke = window.__TAURI__.core.invoke;
const prefs = (() => {
  try { return JSON.parse(localStorage.getItem("tiscord.stream.prefs") || "{}") || {}; }
  catch { return {}; }
})();
const choice = {};
function segments(id, values, fallback) {
  choice[id] = Object.hasOwn(values, prefs[id]) ? prefs[id] : fallback;
  for (const [value, label] of Object.entries(values)) {
    const button = document.createElement("button");
    button.textContent = label;
    button.setAttribute("aria-pressed", String(choice[id]) === value);
    button.onclick = () => {
      choice[id] = id === "fps" ? Number(value) : value;
      for (const other of $(id).children) other.setAttribute("aria-pressed", other === button);
    };
    $(id).append(button);
  }
}
segments("resolution", {"720p":"720p", "1080p":"1080p", source:"1440p", "4k":"4K"}, "1080p");
segments("fps", {5:"5 FPS",15:"15 FPS",30:"30 FPS",60:"60 FPS"}, 30);
function error(reason) { $("hint").textContent = String(reason); }
function finish(value) {
  $("start").disabled = true;
  invoke("screen_choose", {choice:value}).catch(reason => { error(reason); $("start").disabled = false; });
}
$("cancel").onclick = () => finish(null);
document.addEventListener("keydown", e => { if (e.key === "Escape") finish(null); });
invoke("screen_choices").then(displays => {
  for (const d of displays) $("source").add(new Option(d.label + " · " + d.width + " × " + d.height, d.id));
  if (navigator.mediaDevices?.getDisplayMedia) $("source").add(new Option("Window or tab · system picker", ""));
  function update() {
    const d = displays.find(item => item.id === $("source").value);
    $("notice").textContent = d ? "The entire display will be visible, including notifications." : "Choose the window or tab in the system picker next.";
    $("audio").disabled = !!d && !d.audio;
    $("audio").checked = false;
    const nativeWinAudio = !d && /Windows/i.test(navigator.userAgent) && displays.some(item => item.audio);
    $("hint").textContent = !d
      ? (nativeWinAudio ? "Other apps may be heard. Tiscord audio is excluded." : "Audio availability depends on the selected source.")
      : d.audio ? "Other apps may be heard. Tiscord audio is excluded." : "This display does not support system audio.";
    $("start").textContent = d ? "Share display" : "Choose window";
    $("start").disabled = false;
  }
  $("source").onchange = update;
  update();
  $("start").onclick = e => {
    if (!e.isTrusted) return;
    finish({...choice, display:$("source").value, audio:$("audio").checked && !$("audio").disabled});
  };
}).catch(error);

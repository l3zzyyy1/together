const socket = io();
const $ = id => document.getElementById(id);
let roomId = null, playerType = null, media = null, suppress = false, lastState = null, ytPlayer = null, ytReady = false;
const params = new URLSearchParams(location.search);
if (params.get("room")) $("roomCode").value = params.get("room").toUpperCase();

socket.on("connect", () => $("connection").textContent = "Сервер подключён");
socket.on("disconnect", () => $("connection").textContent = "Нет соединения");
socket.on("error-message", msg => alert(msg));
$("createRoom").onclick = () => {
  const code = Math.random().toString(36).slice(2, 8).toUpperCase();
  join(code);
};
$("joinRoom").onclick = () => join($("roomCode").value.trim().toUpperCase());
$("roomCode").addEventListener("keydown", e => { if (e.key === "Enter") $("joinRoom").click(); });
function join(code) {
  if (!code) return alert("Введите код комнаты.");
  socket.emit("join-room", { roomId: code, name: $("nickname").value.trim() || "Гость" });
}
socket.on("joined", ({roomId: id, state}) => {
  roomId = id; $("welcome").classList.add("hidden"); $("watch").classList.remove("hidden");
  $("roomLabel").textContent = id; history.replaceState({}, "", `?room=${id}`); renderState(state);
});
socket.on("room-state", renderState);
socket.on("playback", syncPlayback);

function renderState(state) {
  lastState = state;
  $("memberCount").textContent = state.members.length;
  $("members").innerHTML = state.members.map(m => `<span class="member">${escapeHtml(m.name)}</span>`).join("");
  if (state.video && (!media || media.dataset.url !== state.video.url)) loadVideo(state.video);
  if (state.video) $("videoTitle").textContent = state.video.title;
  if (state.video && media) applyPlayback(state.playing, state.currentTime);
}
function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }
function loadVideo(video) {
  $("emptyPlayer").classList.add("hidden"); $("player").classList.remove("hidden");
  $("player").innerHTML = ""; media = null; ytPlayer = null; playerType = video.type;
  const url = video.url; let el;
  if (video.type === "mp4" || /\.(mp4|webm|ogg|mov)(\?.*)?$/i.test(url)) {
    el = document.createElement("video"); el.src = url; el.controls = true; el.playsInline = true;
    el.addEventListener("play", () => sendPlayback(true)); el.addEventListener("pause", () => { if (!el.ended) sendPlayback(false); });
    el.addEventListener("seeked", () => sendPlayback(!el.paused));
    $("player").append(el); media = el;
  } else if (video.type === "youtube") {
    const id = youtubeId(url);
    if (!id) return unsupported("Не удалось распознать ссылку YouTube.");
    el = document.createElement("iframe"); el.allow = "autoplay; encrypted-media; picture-in-picture"; el.allowFullscreen = true;
    el.src = `https://www.youtube.com/embed/${id}?enablejsapi=1&origin=${encodeURIComponent(location.origin)}`;
    $("player").append(el); media = el;
    loadYouTubeApi();
    el.addEventListener("load", () => {
      try {
        ytPlayer = new YT.Player(el, { events: {
          onReady: () => { ytReady = true; },
          onStateChange: event => {
            if (suppress) return;
            if (event.data === YT.PlayerState.PLAYING) sendPlayback(true);
            if (event.data === YT.PlayerState.PAUSED || event.data === YT.PlayerState.ENDED) sendPlayback(false);
          }
        }});
      } catch {}
    });
  } else {
    let embed = url;
    if (video.type === "twitch") {
      const channel = twitchChannel(url);
      if (!channel) return unsupported("Укажите ссылку на канал Twitch.");
      embed = `https://player.twitch.tv/?channel=${encodeURIComponent(channel)}&parent=${location.hostname}&muted=false`;
    } else if (video.type === "tiktok") {
      const id = (url.match(/\/video\/(\d+)/) || [])[1];
      if (!id) return unsupported("Для TikTok нужна ссылка на конкретное видео.");
      embed = `https://www.tiktok.com/player/v1/${id}`;
    }
    el = document.createElement("iframe"); el.src = embed; el.allow = "autoplay; fullscreen; picture-in-picture"; el.allowFullscreen = true;
    $("player").append(el); media = el;
  }
  media.dataset.url = url;
}
function unsupported(msg) { $("player").innerHTML = `<div class="empty-player"><h3>Не удалось открыть видео</h3><p>${escapeHtml(msg)}</p></div>`; media = null; }
function youtubeId(url) { try { const u = new URL(url); if (u.hostname.includes("youtu.be")) return u.pathname.slice(1); if (u.hostname.includes("youtube.com")) return u.searchParams.get("v") || u.pathname.split("/").pop(); } catch {} return null; }
function twitchChannel(url) { try { return new URL(url).pathname.split("/").filter(Boolean)[0]; } catch { return null; } }
function loadYouTubeApi() { if (window.YT) return; const s = document.createElement("script"); s.src = "https://www.youtube.com/iframe_api"; document.head.append(s); }
function applyPlayback(playing, time) {
  if (!media || suppress) return;
  suppress = true;
  if (media.tagName === "VIDEO") {
    if (Math.abs(media.currentTime - time) > 1.5) media.currentTime = time;
    if (playing) media.play().catch(() => {}); else media.pause();
  } else if (playerType === "youtube" && ytPlayer && ytReady) {
    try { if (Math.abs(ytPlayer.getCurrentTime() - time) > 2) ytPlayer.seekTo(time, true); playing ? ytPlayer.playVideo() : ytPlayer.pauseVideo(); } catch {}
  }
  setTimeout(() => suppress = false, 350);
}
function syncPlayback(data) { if (!media) return; applyPlayback(data.playing, data.currentTime + (data.playing ? (Date.now() - data.sentAt)/1000 : 0)); }
function sendPlayback(playing) {
  if (suppress || !roomId || !media) return;
  const t = media.tagName === "VIDEO" ? media.currentTime : (ytPlayer && ytReady ? ytPlayer.getCurrentTime() : 0);
  socket.emit("playback", { playing, currentTime: t });
}
$("addUrl").onclick = () => {
  const url = $("videoUrl").value.trim(); if (!url) return;
  const tab = document.querySelector(".tab.active").dataset.type;
  let type = tab;
  if (tab === "url") type = /\.(mp4|webm|ogg|mov)(\?.*)?$/i.test(url) ? "mp4" : "embed";
  socket.emit("set-video", { type, url, title: titleFromUrl(url) });
  $("videoUrl").value = "";
};
function titleFromUrl(url) { try { return new URL(url).hostname.replace(/^www\./,"") + " video"; } catch { return "Видео"; } }
document.querySelectorAll(".tab").forEach(tab => tab.onclick = () => {
  document.querySelectorAll(".tab").forEach(t => t.classList.remove("active")); tab.classList.add("active");
  const upload = tab.dataset.type === "upload"; $("urlEntry").classList.toggle("hidden", upload); $("uploadEntry").classList.toggle("hidden", !upload);
  $("videoUrl").placeholder = tab.dataset.type === "youtube" ? "Ссылка на YouTube" : tab.dataset.type === "twitch" ? "Ссылка на канал Twitch" : tab.dataset.type === "tiktok" ? "Ссылка на TikTok-видео" : "Вставьте ссылку на MP4 или embed-страницу";
});
$("videoFile").onchange = async e => {
  const file = e.target.files[0]; if (!file) return;
  $("uploadName").textContent = "Загрузка…";
  const form = new FormData(); form.append("video", file);
  try {
    const response = await fetch("/api/upload", { method: "POST", body: form });
    const result = await response.json(); if (!response.ok) throw new Error(result.error || "Ошибка загрузки");
    socket.emit("set-video", { type: "mp4", url: result.url, title: result.name });
    $("uploadName").textContent = "Загружено: " + result.name;
  } catch (err) { $("uploadName").textContent = err.message; }
};
$("copyInvite").onclick = async () => {
  const link = `${location.origin}/?room=${roomId}`;
  try { await navigator.clipboard.writeText(link); $("copyInvite").textContent = "Ссылка скопирована ✓"; }
  catch { prompt("Скопируйте ссылку:", link); }
};
$("leaveRoom").onclick = () => { location.href = location.pathname; };
$("chatForm").onsubmit = e => { e.preventDefault(); const value = $("chatInput").value.trim(); if (!value) return; socket.emit("chat-message", value); $("chatInput").value = ""; };
socket.on("chat-message", item => {
  const empty = $("messages").querySelector(".chat-empty"); if (empty) empty.remove();
  const div = document.createElement("div"); div.className = "message";
  const name = document.createElement("b"); name.textContent = item.name;
  const body = document.createElement("span"); body.textContent = item.message;
  div.append(name, body); $("messages").append(div); $("messages").scrollTop = $("messages").scrollHeight;
});
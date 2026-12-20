const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*" } });
const PORT = process.env.PORT || 3000;
const uploadsDir = path.join(__dirname, "uploads");
fs.mkdirSync(uploadsDir, { recursive: true });

app.use(express.json({ limit: "2mb" }));
app.use(express.static(path.join(__dirname, "public")));
app.use("/uploads", express.static(uploadsDir));

const storage = multer.diskStorage({
  destination: (_, __, cb) => cb(null, uploadsDir),
  filename: (_, file, cb) => {
    const safe = path.basename(file.originalname).replace(/[^a-zA-Z0-9._-]/g, "_");
    cb(null, `${Date.now()}-${crypto.randomBytes(4).toString("hex")}-${safe}`);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: 1024 * 1024 * 1024 },
  fileFilter: (_, file, cb) => {
    if (file.mimetype.startsWith("video/")) cb(null, true);
    else cb(new Error("Можно загружать только видеофайлы."));
  }
});

const rooms = new Map();
const makeRoom = () => ({
  video: null, playing: false, currentTime: 0, updatedAt: Date.now(),
  members: new Map()
});
function snapshot(room) {
  return {
    video: room.video,
    playing: room.playing,
    currentTime: room.currentTime + (room.playing ? (Date.now() - room.updatedAt) / 1000 : 0),
    members: [...room.members.values()]
  };
}
function broadcast(roomId) {
  const room = rooms.get(roomId);
  if (room) io.to(roomId).emit("room-state", snapshot(room));
}
function validRoom(id) { return /^[A-Z0-9]{5,8}$/.test(id); }

app.post("/api/upload", (req, res) => {
  upload.single("video")(req, res, err => {
    if (err) return res.status(400).json({ error: err.message });
    if (!req.file) return res.status(400).json({ error: "Файл не получен." });
    res.json({ url: `/uploads/${encodeURIComponent(req.file.filename)}`, name: req.file.originalname });
  });
});

io.on("connection", socket => {
  socket.on("join-room", ({ roomId, name }) => {
    roomId = String(roomId || "").toUpperCase();
    name = String(name || "Гость").trim().slice(0, 24) || "Гость";
    if (!validRoom(roomId)) return socket.emit("error-message", "Некорректный код комнаты.");
    if (!rooms.has(roomId)) rooms.set(roomId, makeRoom());
    const room = rooms.get(roomId);
    socket.data.roomId = roomId;
    socket.data.name = name;
    socket.join(roomId);
    room.members.set(socket.id, { id: socket.id, name });
    socket.emit("joined", { roomId, state: snapshot(room) });
    broadcast(roomId);
  });

  socket.on("set-video", video => {
    const room = rooms.get(socket.data.roomId);
    if (!room || !video || typeof video.url !== "string") return;
    room.video = { type: video.type, url: video.url, title: String(video.title || "Видео").slice(0, 120) };
    room.playing = false; room.currentTime = 0; room.updatedAt = Date.now();
    broadcast(socket.data.roomId);
  });

  socket.on("playback", data => {
    const room = rooms.get(socket.data.roomId);
    if (!room || !room.video) return;
    if (Number.isFinite(data.currentTime)) room.currentTime = Math.max(0, data.currentTime);
    room.playing = Boolean(data.playing);
    room.updatedAt = Date.now();
    socket.to(socket.data.roomId).emit("playback", {
      playing: room.playing, currentTime: room.currentTime, sentAt: room.updatedAt
    });
  });

  socket.on("chat-message", message => {
    const roomId = socket.data.roomId;
    if (!roomId) return;
    const body = String(message || "").trim().slice(0, 500);
    if (!body) return;
    io.to(roomId).emit("chat-message", {
      name: socket.data.name, message: body, at: Date.now()
    });
  });

  socket.on("disconnect", () => {
    const roomId = socket.data.roomId;
    const room = rooms.get(roomId);
    if (!room) return;
    room.members.delete(socket.id);
    if (!room.members.size && !room.video) rooms.delete(roomId);
    else broadcast(roomId);
  });
});

app.get("*", (_, res) => res.sendFile(path.join(__dirname, "public", "index.html")));
server.listen(PORT, () => console.log(`Together is running on http://localhost:${PORT}`));
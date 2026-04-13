// PATH: backend/server.js
import express from "express";
import dotenv from "dotenv";
import http from "http";
import cors from "cors";
import helmet from "helmet";
import mongoose from "mongoose";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";
import { Server } from "socket.io";

import connectDB from "./config/db.js";

// Routes
import userRoutes from "./routes/userRoutes.js";
import vehicleRoutes from "./routes/vehicleRoutes.js";
import serviceRoutes from "./routes/serviceRoutes.js";
import technicianRoutes from "./routes/technicianRoutes.js";
import walletRoutes from "./routes/walletRoutes.js";
import orderRoutes from "./routes/orderRoutes.js";
import paymentRoutes from "./routes/paymentRoutes.js";
import feedbackRoutes from "./routes/feedbackRoutes.js";
import accidentRoutes from "./routes/accidentRoutes.js";
import carTypesRoutes from "./routes/carTypes.routes.js";
import maintenanceRoutes from "./routes/maintenance.routes.js";
import supportChatRoutes from "./routes/supportChatRoutes.js";
import centerRoutes from "./routes/centerRoutes.js";
import orderEstimateRoutes from "./routes/orderEstimate.routes.js";
import mapsRoutes from "./routes/maps.routes.js";

// AI routes
import aiRoutes from "./routes/aiRoutes.js";

// Socket modules
import { attachSupportChatSocket } from "./socket/supportChatSocket.js";
import Order from "./models/orderModel.js";
import Center from "./models/centerModel.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.join(__dirname, ".env") });

const app = express();
const server = http.createServer(app);

// ===================== ENV =====================
const IS_PROD = process.env.NODE_ENV === "production";
const PORT = Number(process.env.PORT || 5555);
const HOST = process.env.HOST || "0.0.0.0";
const ORDER_TIMEOUT_SEC = Number(process.env.ORDER_TIMEOUT_SEC || 60);
const BODY_LIMIT = process.env.BODY_LIMIT || "2mb";
const SOCKET_PATH = process.env.SOCKET_PATH || "/socket.io";

const CORS_ORIGINS = (process.env.CORS_ORIGINS || "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

// ===================== App Settings =====================
app.set("trust proxy", 1);

// ===================== Mongoose =====================
mongoose.set("autoIndex", !IS_PROD);
mongoose.set("bufferCommands", false);

// ===================== Security + Parsing =====================
app.use(
  helmet({
    crossOriginResourcePolicy: false,
    crossOriginOpenerPolicy: false,
    contentSecurityPolicy: false,
  })
);

app.use(express.json({ limit: BODY_LIMIT }));
app.use(express.urlencoded({ extended: true, limit: BODY_LIMIT }));

// ===================== CORS Helpers =====================
function isOriginAllowed(origin) {
  if (!origin) return true; // mobile / postman / native apps

  if (!IS_PROD) return true;

  if (CORS_ORIGINS.length === 0) return true;

  return CORS_ORIGINS.includes(origin);
}

const corsOptions = {
  origin: (origin, cb) => {
    if (isOriginAllowed(origin)) return cb(null, true);
    return cb(new Error(`CORS blocked: ${origin}`));
  },
  credentials: true,
  methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS", "HEAD"],
  allowedHeaders: [
    "Content-Type",
    "Authorization",
    "Accept",
    "Origin",
    "X-Requested-With",
  ],
};

app.use(cors(corsOptions));

// مهم للـ preflight
app.use((req, res, next) => {
  if (req.method === "OPTIONS") {
    return res.sendStatus(204);
  }
  return next();
});

// ===================== Debug Logger =====================
if (!IS_PROD) {
  console.log("GOOGLE WEB KEY LOADED:", !!process.env.GOOGLE_MAPS_API_KEY);
  console.log(
    "GOOGLE SERVER KEY LOADED:",
    !!process.env.GOOGLE_SERVER_MAPS_KEY
  );

  if (CORS_ORIGINS.length > 0) {
    console.log("CORS_ORIGINS:", CORS_ORIGINS);
  } else {
    console.log("CORS_ORIGINS: [DEV MODE => allow all origins]");
  }

  app.use((req, res, next) => {
    const startedAt = Date.now();

    console.log(
      "➡️",
      req.method,
      req.originalUrl,
      "| origin:",
      req.headers.origin || "N/A",
      "| ip:",
      req.ip || req.socket?.remoteAddress || "N/A"
    );

    res.on("finish", () => {
      const ms = Date.now() - startedAt;
      console.log(
        "⬅️",
        req.method,
        req.originalUrl,
        "| status:",
        res.statusCode,
        "|",
        `${ms}ms`
      );
    });

    next();
  });
}

// ===================== Health =====================
app.get("/", (req, res) => {
  res.status(200).send("🚗 Doctor Car Backend يعمل بنجاح ✅");
});

app.get("/api/health", (req, res) => {
  const dbState = mongoose.connection?.readyState ?? 0;

  const dbStateMap = {
    0: "disconnected",
    1: "connected",
    2: "connecting",
    3: "disconnecting",
  };

  res.json({
    ok: true,
    message: "API is healthy ✅",
    port: PORT,
    host: HOST,
    db: {
      readyState: dbState,
      status: dbStateMap[dbState] || "unknown",
      connected: dbState === 1,
      name: mongoose.connection?.name || null,
      host: mongoose.connection?.host || null,
    },
    env: process.env.NODE_ENV || "development",
    googleWebKeyLoaded: !!process.env.GOOGLE_MAPS_API_KEY,
    googleServerKeyLoaded: !!process.env.GOOGLE_SERVER_MAPS_KEY,
    socketPath: SOCKET_PATH,
    bestLocalIP: getBestLocalIP(),
    allLocalIPs: getAllLocalIPv4(),
    uptimeSec: Math.round(process.uptime()),
    now: new Date().toISOString(),
  });
});

app.get("/api/debug/network", (req, res) => {
  const localIP = getBestLocalIP();

  res.json({
    ok: true,
    host: HOST,
    port: PORT,
    localIP,
    allIPs: getAllLocalIPv4(),
    urlFromSameWifi: `http://${localIP}:${PORT}`,
    healthUrl: `http://${localIP}:${PORT}/api/health`,
    socketUrl: `http://${localIP}:${PORT}`,
    note: "لو بتجرب من Android Emulator استخدم 10.0.2.2 بدل localhost",
  });
});

app.get("/api/debug/socket", (req, res) => {
  res.json({
    ok: true,
    socketPath: SOCKET_PATH,
    transports: ["websocket", "polling"],
    onlineTechnicians: onlineTechnicians.size,
  });
});

// ===================== DB Guard =====================
function dbReadyGuard(req, res, next) {
  const openPaths = new Set([
    "/",
    "/api/health",
    "/api/debug/network",
    "/api/debug/socket",
  ]);

  if (!IS_PROD) {
    openPaths.add("/api/test/fake-order");
  }

  if (openPaths.has(req.path) || req.path.startsWith(SOCKET_PATH)) {
    return next();
  }

  if (mongoose.connection?.readyState !== 1) {
    return res.status(503).json({
      success: false,
      message: "Database not connected",
      code: "DB_UNAVAILABLE",
    });
  }

  return next();
}

app.use(dbReadyGuard);

// ===================== Socket =====================
export const io = new Server(server, {
  path: SOCKET_PATH,
  cors: {
    origin: (origin, cb) => {
      if (isOriginAllowed(origin)) return cb(null, true);
      return cb(new Error(`Socket CORS blocked: ${origin}`));
    },
    credentials: true,
    methods: ["GET", "POST"],
  },
  transports: ["websocket", "polling"],
  allowEIO3: true,
  pingTimeout: 20000,
  pingInterval: 25000,
});

// techId -> socketId
export const onlineTechnicians = new Map();

// orderId -> timeout timer
const orderTimeoutTimers = new Map();

function clearOrderTimeout(orderId) {
  const key = String(orderId);
  const old = orderTimeoutTimers.get(key);
  if (old) clearTimeout(old);
  orderTimeoutTimers.delete(key);
}

function scheduleOrderTimeout(orderId, userId) {
  try {
    if (!orderId) return;

    clearOrderTimeout(orderId);

    const timer = setTimeout(async () => {
      try {
        if (mongoose.connection?.readyState !== 1) {
          console.warn(
            `⚠️ Skipping timeout handler for order ${orderId}: DB not connected`
          );
          return;
        }

        const order = await Order.findById(orderId);
        if (!order) return;

        const st = String(order.status || "");
        if (
          [
            "assigned",
            "accepted",
            "in_progress",
            "completed",
            "canceled",
            "timeout",
          ].includes(st)
        ) {
          return;
        }

        order.status = "timeout";
        await order.save();

        const payload = {
          orderId: String(orderId),
          status: "timeout",
          message: "لم يتم العثور على فني الآن",
        };

        io.to(String(orderId)).emit("orderStatusUpdated", payload);

        if (userId) {
          io.to(`user:${String(userId)}`).emit("order:timeout", payload);
          io.to(`user:${String(userId)}`).emit("orderStatusUpdated", payload);
        }

        console.log(`⏱️ Order timeout: ${orderId}`);
      } catch (e) {
        console.error("❌ timeout handler:", e?.message || e);
      } finally {
        clearOrderTimeout(orderId);
      }
    }, ORDER_TIMEOUT_SEC * 1000);

    orderTimeoutTimers.set(String(orderId), timer);
  } catch (e) {
    console.error("❌ scheduleOrderTimeout:", e?.message || e);
  }
}

// pass io to controllers
app.use((req, res, next) => {
  req.io = io;
  next();
});

// ===================== Routes =====================
app.use("/api/users", userRoutes);
app.use("/api/vehicles", vehicleRoutes);
app.use("/api/services", serviceRoutes);
app.use("/api/technicians", technicianRoutes);
app.use("/api/wallet", walletRoutes);
app.use("/api/ai", aiRoutes);
app.use("/api/maps", mapsRoutes);

// Hook before order routes
app.use("/api/orders", (req, res, next) => {
  const originalJson = res.json.bind(res);

  res.json = (body) => {
    try {
      const isCreateOrderRequest =
        req.method === "POST" &&
        req.baseUrl === "/api/orders" &&
        (req.path === "/" || req.path === "");

      if (isCreateOrderRequest && res.statusCode === 201 && body?.order?._id) {
        const orderId = String(body.order._id);
        const userId = String(body.order.user?._id || body.order.user || "");

        scheduleOrderTimeout(orderId, userId);

        console.log(
          `⏱️ Timeout scheduled from hook: ${orderId} (${ORDER_TIMEOUT_SEC}s)`
        );
      }
    } catch (e) {
      console.warn("⚠️ timeout hook failed:", e?.message || e);
    }

    return originalJson(body);
  };

  next();
});

app.use("/api/orders", orderRoutes);
app.use("/api/orders", orderEstimateRoutes);

app.use("/api/payments", paymentRoutes);
app.use("/api/feedback", feedbackRoutes);
app.use("/api/accidents", accidentRoutes);
app.use("/api/maintenance", maintenanceRoutes);
app.use("/api/car-types", carTypesRoutes);
app.use("/api/support", supportChatRoutes);
app.use("/api/centers", centerRoutes);

// ===================== DEV TEST =====================
if (!IS_PROD) {
  app.post("/api/test/fake-order", (req, res) => {
    const fakeOrder = {
      _id: "ORDER_TEST_123",
      userName: "محمد إبراهيم",
      serviceType: "battery",
      distance: 3,
      chatId: "CHAT_TEST_123",
      status: "pending",
      createdAt: new Date().toISOString(),
    };

    io.to("technicians").emit("order:new", fakeOrder);
    console.log("🧪 Fake order emitted to technicians:", fakeOrder);

    return res.json({ ok: true, sentTo: "technicians" });
  });
}

// ===================== Socket Logic =====================
io.on("connection", (socket) => {
  console.log("🟢 Socket connected:", socket.id);

  try {
    attachSupportChatSocket(io, socket);
    console.log("💬 Support chat attached:", socket.id);
  } catch (e) {
    console.warn("⚠️ supportChat attach error:", e?.message || e);
  }

  socket.on("user:online", (payload = {}) => {
    const { userId } = payload;
    if (!userId) return;

    socket.join(`user:${String(userId)}`);
    console.log(`👤 user online: ${userId} -> ${socket.id}`);
  });

  socket.on("technician:online", (payload = {}) => {
    const { technicianId } = payload;
    if (!technicianId) return;

    const techId = String(technicianId);
    onlineTechnicians.set(techId, socket.id);

    socket.join("technicians");
    socket.join(`technician:${techId}`);

    socket.emit("technician:online:ok", {
      technicianId: techId,
      socketId: socket.id,
      onlineCount: onlineTechnicians.size,
    });

    console.log(`🛠️ technician online: ${techId} -> ${socket.id}`);
  });

  socket.on("joinOrderRoom", (payload) => {
    const orderId =
      typeof payload === "string" ? payload : payload?.orderId || payload?._id;

    if (!orderId) return;

    socket.join(String(orderId));

    socket.emit("joinOrderRoom:ok", {
      orderId: String(orderId),
      socketId: socket.id,
    });

    console.log(`📦 joined order room: ${String(orderId)} -> ${socket.id}`);
  });

  socket.on("leaveOrderRoom", (payload) => {
    const orderId =
      typeof payload === "string" ? payload : payload?.orderId || payload?._id;

    if (!orderId) return;

    socket.leave(String(orderId));

    socket.emit("leaveOrderRoom:ok", {
      orderId: String(orderId),
      socketId: socket.id,
    });

    console.log(`📦 left order room: ${String(orderId)} -> ${socket.id}`);
  });

  socket.on("technician:location:update", async (payload = {}) => {
    try {
      if (mongoose.connection?.readyState !== 1) {
        socket.emit("technician:location:ack", {
          ok: false,
          reason: "Database not connected",
        });
        return;
      }

      const technicianId = payload.technicianId
        ? String(payload.technicianId)
        : null;
      const orderId = payload.orderId ? String(payload.orderId) : null;

      const rawLoc = payload.location || {};
      const lat = Number(rawLoc.lat ?? payload.lat);
      const lng = Number(rawLoc.lng ?? payload.lng);

      const heading =
        rawLoc.heading != null
          ? Number(rawLoc.heading)
          : payload.heading != null
            ? Number(payload.heading)
            : null;

      const speed =
        rawLoc.speed != null
          ? Number(rawLoc.speed)
          : payload.speed != null
            ? Number(payload.speed)
            : null;

      if (!technicianId || !orderId) return;
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;

      const locationPayload = {
        orderId,
        technicianId,
        location: {
          lat,
          lng,
          ...(heading != null && Number.isFinite(heading) ? { heading } : {}),
          ...(speed != null && Number.isFinite(speed) ? { speed } : {}),
        },
        ...(heading != null && Number.isFinite(heading) ? { heading } : {}),
        ...(speed != null && Number.isFinite(speed) ? { speed } : {}),
        ts: payload.ts || new Date().toISOString(),
      };

      socket.emit("technician:location:ack", {
        ok: true,
        orderId,
        technicianId,
        ts: new Date().toISOString(),
      });

      socket.to(orderId).emit("technicianLocationUpdate", locationPayload);
      socket.to(orderId).emit("technician:location:updated", locationPayload);

      try {
        await Order.findByIdAndUpdate(
          orderId,
          {
            $set: {
              "tracking.lastTechnicianLocation": {
                lat,
                lng,
                ...(heading != null && Number.isFinite(heading) ? { heading } : {}),
                ...(speed != null && Number.isFinite(speed) ? { speed } : {}),
                updatedAt: new Date(),
              },
            },
          },
          { new: false }
        );
      } catch (dbErr) {
        console.warn(
          "⚠️ tracking location db update failed:",
          dbErr?.message || dbErr
        );
      }

      console.log(
        `📍 technician live location -> order ${orderId} | tech ${technicianId} | ${lat}, ${lng}`
      );
    } catch (e) {
      console.error("❌ technician:location:update:", e?.message || e);
    }
  });

  socket.on("order:cancel", async (payload = {}) => {
    const { orderId, userId } = payload;
    if (!orderId) return;

    try {
      if (mongoose.connection?.readyState !== 1) {
        socket.emit("order:cancel:failed", {
          orderId,
          reason: "Database not connected",
        });
        return;
      }

      const order = await Order.findById(orderId);
      if (!order) {
        socket.emit("order:cancel:failed", {
          orderId,
          reason: "Order not found",
        });
        return;
      }

      const st = String(order.status || "");
      if (["assigned", "accepted", "in_progress", "completed"].includes(st)) {
        socket.emit("order:cancel:failed", {
          orderId,
          reason: "Order cannot be canceled in current status",
        });
        return;
      }

      order.status = "canceled";
      await order.save();

      clearOrderTimeout(orderId);

      const payloadOut = {
        orderId: String(orderId),
        status: "canceled",
        message: "تم إلغاء الطلب",
      };

      io.to(String(orderId)).emit("orderStatusUpdated", payloadOut);

      const uid = userId || order.user?._id || order.user;
      if (uid) {
        io.to(`user:${String(uid)}`).emit("order:canceled", payloadOut);
        io.to(`user:${String(uid)}`).emit("orderStatusUpdated", payloadOut);
      }

      console.log(`🛑 Order canceled: ${orderId}`);
    } catch (e) {
      console.error("❌ order:cancel:", e?.message || e);
      socket.emit("order:cancel:failed", {
        orderId,
        reason: "Server error",
      });
    }
  });

  socket.on("order:accept", async (payload = {}) => {
    const { orderId, technicianId } = payload;
    if (!orderId || !technicianId) return;

    try {
      if (mongoose.connection?.readyState !== 1) {
        socket.emit("order:accept:failed", {
          orderId,
          reason: "Database not connected",
        });
        return;
      }

      const updated = await Order.findOneAndUpdate(
        {
          _id: orderId,
          status: { $in: ["pending", "searching", "contacting"] },
        },
        {
          $set: {
            status: "assigned",
            acceptedAt: new Date(),
            "technician.techId": String(technicianId),
          },
        },
        { new: true }
      );

      if (!updated) {
        socket.emit("order:accept:failed", {
          orderId,
          reason: "Order already taken / not pending",
        });
        return;
      }

      clearOrderTimeout(orderId);

      const payloadOut = updated.toObject ? updated.toObject() : updated;

      socket.emit("order:accepted", payloadOut);

      const userId = payloadOut.user?._id || payloadOut.user;
      if (userId) {
        io.to(`user:${String(userId)}`).emit("order:accepted", payloadOut);
        io.to(`user:${String(userId)}`).emit("orderStatusUpdated", {
          orderId: String(orderId),
          status: "assigned",
          message: "تم العثور على فني",
          technicianId: String(technicianId),
        });
      }

      io.to(String(orderId)).emit("orderStatusUpdated", {
        orderId: String(orderId),
        status: "assigned",
        message: "تم العثور على فني",
        technicianId: String(technicianId),
      });

      console.log(`✅ Order assigned: ${orderId} by tech ${technicianId}`);
    } catch (e) {
      console.error("❌ order:accept:", e?.message || e);
      socket.emit("order:accept:failed", {
        orderId,
        reason: "Server error",
      });
    }
  });

  socket.on("order:reject", (payload = {}) => {
    const { orderId, technicianId } = payload;
    if (!orderId || !technicianId) return;

    console.log(`❌ Order rejected: ${orderId} by tech ${technicianId}`);
  });

  socket.on("disconnect", (reason) => {
    for (const [techId, sId] of onlineTechnicians.entries()) {
      if (sId === socket.id) {
        onlineTechnicians.delete(techId);
        console.log(`🛑 technician offline: ${techId}`);
        break;
      }
    }

    console.log("🔴 Socket disconnected:", socket.id, "| reason:", reason);
  });
});

// ===================== Helper endpoint =====================
app.post("/api/orders/:id/start-timeout", async (req, res) => {
  try {
    if (mongoose.connection?.readyState !== 1) {
      return res.status(503).json({
        success: false,
        message: "Database not connected",
        code: "DB_UNAVAILABLE",
      });
    }

    const orderId = String(req.params.id);
    const order = await Order.findById(orderId);

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }

    const userId = order.user?._id || order.user;
    scheduleOrderTimeout(orderId, userId);

    return res.json({
      success: true,
      orderId,
      timeoutSec: ORDER_TIMEOUT_SEC,
    });
  } catch (e) {
    return res.status(500).json({
      success: false,
      message: e?.message || "Server error",
    });
  }
});

// ===================== 404 Handler =====================
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: `Route not found: ${req.method} ${req.originalUrl}`,
  });
});

// ===================== Error Handler =====================
app.use((err, req, res, next) => {
  console.error("🔥 Unhandled error:", err);

  const statusCode = err?.status || err?.statusCode || 500;

  res.status(statusCode).json({
    success: false,
    message: err?.message || "Server error",
  });
});

// ===================== Utils =====================
function getAllLocalIPv4() {
  const interfaces = os.networkInterfaces();
  const ips = [];

  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name] || []) {
      if (iface.family === "IPv4" && !iface.internal) {
        ips.push({
          name,
          address: iface.address,
          netmask: iface.netmask,
        });
      }
    }
  }

  return ips;
}

function getBestLocalIP() {
  const all = getAllLocalIPv4();

  const wifiLike = all.find(
    (i) =>
      /wi-?fi|wireless|wlan/i.test(i.name) ||
      i.address.startsWith("192.168.") ||
      i.address.startsWith("10.")
  );
  if (wifiLike) return wifiLike.address;

  const nonHyperV = all.find(
    (i) =>
      !/vEthernet|Hyper-V|VMware|VirtualBox|Default Switch/i.test(i.name)
  );
  if (nonHyperV) return nonHyperV.address;

  return all[0]?.address || "localhost";
}

// ===================== Start =====================
async function startServer() {
  server.on("error", (err) => {
    if (err?.code === "EADDRINUSE") {
      console.error(`❌ Port ${PORT} is already in use.`);
      process.exit(1);
    }

    console.error("❌ Server error:", err?.message || err);
    process.exit(1);
  });

  try {
    await connectDB();
    console.log("✅ MongoDB connected");
  } catch (e) {
    console.error("⚠️ DB connect failed:", e?.message || e);
    if (IS_PROD) process.exit(1);
  }

  if (mongoose.connection?.readyState === 1) {
    try {
      await Center.syncIndexes();
      console.log("✅ Center indexes synced (2dsphere ready)");
    } catch (e) {
      console.warn("⚠️ Center index sync failed:", e?.message || e);
    }
  } else {
    console.warn("⚠️ Server started without DB connection");
  }

  server.listen(PORT, HOST, () => {
    const localIP = getBestLocalIP();

    console.log("====================================");
    console.log("🚀 Doctor Car Backend Running ✅");
    console.log(`🌍 Port: ${PORT}`);
    console.log(`🧷 Bound: http://${HOST}:${PORT}`);
    if (!IS_PROD) {
      console.log(`📱 Network (DEV): http://${localIP}:${PORT}`);
      console.log(`❤️ Health: http://${localIP}:${PORT}/api/health`);
      console.log(`🔌 Socket: http://${localIP}:${PORT}${SOCKET_PATH}`);
      console.log(`🧪 Debug Network: http://${localIP}:${PORT}/api/debug/network`);
    }
    console.log(`⏱️ Order Timeout: ${ORDER_TIMEOUT_SEC}s`);
    console.log("🗺️ Maps Directions: /api/maps/directions");
    console.log("====================================");
  });
}

startServer().catch((e) => {
  console.error("❌ Startup failed:", e?.message || e);
  if (IS_PROD) process.exit(1);
});

// ===================== Shutdown =====================
async function gracefulShutdown(signal) {
  console.log(`🧹 Graceful shutdown... (${signal})`);

  try {
    for (const timer of orderTimeoutTimers.values()) {
      clearTimeout(timer);
    }
    orderTimeoutTimers.clear();
  } catch {}

  try {
    io.close();
  } catch {}

  try {
    await mongoose.connection.close();
  } catch {}

  try {
    server.close(() => process.exit(0));
  } catch {
    process.exit(0);
  }
}

process.once("SIGINT", () => gracefulShutdown("SIGINT"));
process.once("SIGTERM", () => gracefulShutdown("SIGTERM"));
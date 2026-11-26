console.log("🔥 SERVER ARRANCANDO");

require("dotenv").config();

const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const path = require("path");
const fs = require("fs");
const db = require("./db");
const csrf = require("csurf");
const cookieParser = require("cookie-parser");

// 🔐 MIDDLEWARES
const auth = require("./middlewares/authMiddleware");
const role = require("./middlewares/roleMiddleware");
const { codigoLimiter, registroLimiter, contactoLimiter } = require("./middlewares/rateLimit");

// 📦 RUTAS
const usuariosRoutes = require("./routes/usuarios");
const animalesRoutes = require("./routes/animales");
const adopcionesRoutes = require("./routes/adopciones");
const adminRoutes = require("./routes/adminRoutes");
const passwordRoutes = require("./routes/passwordRoutes");
const sessionRoutes = require("./routes/sessionRoutes");
const tokenRoutes = require("./routes/tokenRoutes");
const userSettingsRoutes = require("./routes/userSettings");
const contactoRoutes = require("./routes/contactoRoutes");

// 📧 EMAIL
const enviarCorreo = require("./utils/mailer");

// 📁 Crear carpeta uploads si no existe
const uploadDir = path.join(__dirname, "public/uploads");
if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
    console.log("📁 Carpeta public/uploads creada");
}

const app = express();
app.set("trust proxy", 1);

// =============================
// 🔒 SEGURIDAD BASE
// =============================
// CSP desactivada porque las páginas usan scripts inline, YouTube y Google Fonts.
// crossOriginResourcePolicy desactivada para que las imágenes se vean en la app.
app.use(helmet({ crossOriginResourcePolicy: false, contentSecurityPolicy: false }));
app.use(cookieParser());
app.use(express.json({ limit: "100kb" }));
app.use(express.urlencoded({ extended: true, limit: "100kb" }));

// =============================
// 🌐 CORS (lista blanca real)
// =============================
const origenesExtra = (process.env.CORS_ORIGINS || "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);

const allowedOrigins = [
    "http://localhost:5500",
    "http://127.0.0.1:5500",
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://localhost:8100",
    "http://127.0.0.1:8100",
    "capacitor://localhost",
    "http://localhost",
    "https://localhost",
    
    // ✅ Tu URL NUEVA de Render
    "https://refugio-animales-3y0u.onrender.com",
    "https://www.refugio-animales-3y0u.onrender.com",
    
    ...origenesExtra
];

const corsOptions = {
    origin: function (origin, callback) {
        // Sin Origin: misma página, apps móviles, Postman
        if (!origin) return callback(null, true);
        if (allowedOrigins.includes(origin)) return callback(null, true);
        console.warn("⚠️ CORS bloqueado para:", origin);
        return callback(null, false);
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "CSRF-Token", "X-Requested-With", "Accept", "Origin"],
    exposedHeaders: ["Content-Length"],
    preflightContinue: false,
    optionsSuccessStatus: 200
};

app.use(cors(corsOptions));

// =============================
// 🚦 LÍMITES DE INTENTOS
// =============================
app.use("/api/usuarios/login", codigoLimiter);
app.post("/api/usuarios/registro", registroLimiter);
app.use("/api/password", codigoLimiter);
app.post("/api/contacto", contactoLimiter);

// =============================
// 📁 ARCHIVOS ESTÁTICOS (solo carpetas públicas)
// =============================
// ⚠️ NO se sirve __dirname completo: expondría server.js, routes/, .env, etc.
app.use("/uploads", express.static(path.join(__dirname, "public/uploads")));
app.use("/img", express.static(path.join(__dirname, "img")));
app.use("/CSS", express.static(path.join(__dirname, "CSS")));
app.use("/JS", express.static(path.join(__dirname, "JS")));

// =============================
// 🏠 PÁGINAS HTML
// =============================
app.get("/", (req, res) => {
    res.sendFile(path.join(__dirname, "index.html"));
});

// Sirve cualquier "nombre.html" de la raíz (solo letras, números, - y _)
app.get(/^\/([A-Za-z0-9_-]+)\.html$/, (req, res, next) => {
    const archivo = path.join(__dirname, `${req.params[0]}.html`);
    if (!fs.existsSync(archivo)) return next();
    res.sendFile(archivo);
});

// =============================
// 🔐 CSRF CONFIG
// =============================
const csrfProtection = csrf({
    cookie: {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production"
    }
});

app.get("/api/csrf-token", csrfProtection, (req, res) => {
    res.json({ csrfToken: req.csrfToken() });
});

app.use((req, res, next) => {
    // Preflight CORS y lecturas no necesitan CSRF
    if (req.method === "OPTIONS" || req.method === "GET") return next();

    // Peticiones con JWT (app móvil): el navegador no envía este header solo,
    // por lo que no son vulnerables a CSRF. El JWT se valida en cada ruta.
    if (req.headers.authorization && req.headers.authorization.startsWith("Bearer ")) {
        return next();
    }

    const rutasPublicas = [
        "/api/usuarios/login",
        "/api/usuarios/registro",
        "/api/usuarios/login/enviar-codigo",
        "/api/usuarios/login/verificar-codigo",
        "/api/usuarios/logout",
        "/api/usuarios/refresh",
        "/api/password/recuperar",
        "/api/password/reset",
        "/api/contacto"
    ];

    if (rutasPublicas.includes(req.path)) return next();

    return csrfProtection(req, res, next);
});

// =============================
// 🔎 BÚSQUEDA Y FILTROS
// =============================
app.get("/busqueda", (req, res) => {
    const texto = typeof req.query.texto === "string" ? req.query.texto.trim().slice(0, 60) : "";
    if (!texto) return res.json([]);

    db.query(
        "SELECT * FROM animales WHERE (nombre LIKE ? OR raza LIKE ?) AND estado = 'Disponible'",
        [`%${texto}%`, `%${texto}%`],
        (err, result) => {
            if (err) return res.status(500).json({ error: "Error" });
            res.json(result);
        }
    );
});

app.get("/filtro", (req, res) => {
    const edad = typeof req.query.edad === "string" ? req.query.edad : "";
    const tipo = typeof req.query.tipo === "string" ? req.query.tipo : "";

    let sql = "SELECT * FROM animales WHERE estado = 'Disponible'";
    const params = [];

    if (edad) {
        const [min, max] = edad.split("-").map((n) => parseInt(n, 10));
        if (Number.isInteger(min) && Number.isInteger(max)) {
            sql += " AND edad BETWEEN ? AND ?";
            params.push(min, max);
        }
    }
    if (tipo) {
        sql += " AND tipo = ?";
        params.push(tipo);
    }

    db.query(sql, params, (err, result) => {
        if (err) return res.status(500).json({ error: "Error" });
        res.json(result);
    });
});

// =============================
// 📧 PRUEBA DE EMAIL (solo admin, se envía a su propio correo)
// =============================
app.get("/test-email", auth, role("admin", "superadmin"), async (req, res) => {
    try {
        const resultado = await enviarCorreo(
            req.usuario.email,
            "✅ Prueba de correo - Refugio de Animales",
            "La configuración de correo funciona correctamente.",
            `<div style="font-family: Arial, sans-serif; max-width: 600px;">
                <h2 style="color: #4CAF50;">🐾 ¡Prueba exitosa!</h2>
                <p>La configuración de correo está funcionando.</p>
                <p>🕐 Fecha: ${new Date().toLocaleString()}</p>
            </div>`
        );
        res.json({ ok: !!(resultado && resultado.success) });
    } catch (error) {
        console.error("❌ Error en test-email:", error.message);
        res.status(500).json({ ok: false });
    }
});

// =============================
// 🔐 VERIFICAR TOKEN Y ROL
// =============================
app.get("/api/verificar-admin", auth, (req, res) => {
    res.json({
        autenticado: true,
        usuario: req.usuario,
        esAdmin: req.usuario?.rol === "admin" || req.usuario?.rol === "superadmin"
    });
});

// =============================
// 📦 RUTAS API
// =============================

// 1. Rutas públicas (GET de animales)
app.use("/animales", animalesRoutes);

// 2. Rutas de ADMIN
app.use("/admin/animales", auth, animalesRoutes);
app.use("/api/admin", auth, adminRoutes);

// 3. Adopciones
app.use("/api/adopciones", auth, adopcionesRoutes);

// 4. Usuarios (las rutas protegidas usan auth dentro de usuarios.js)
app.use("/api/usuarios", usuariosRoutes);

app.use("/api/password", passwordRoutes);
app.use("/api/contacto", contactoRoutes);
app.use("/api/sessions", auth, sessionRoutes);
app.use("/api/token", auth, tokenRoutes);
app.use("/api/settings", auth, userSettingsRoutes);

// =============================
// ⚠️ MANEJO DE ERRORES
// =============================
app.use((err, req, res, next) => {
    if (err.code === "EBADCSRFTOKEN") {
        return res.status(403).json({ error: "Token CSRF inválido o ausente" });
    }
    if (err.type === "entity.too.large") {
        return res.status(413).json({ error: "Solicitud demasiado grande" });
    }
    if (err.type === "entity.parse.failed") {
        return res.status(400).json({ error: "JSON inválido" });
    }
    if (err.name === "MulterError" || (err.message && err.message.startsWith("Solo imágenes"))) {
        return res.status(400).json({ error: err.message });
    }
    console.error("❌ Error no controlado:", err.message);
    res.status(500).json({ error: "Error interno del servidor" });
});

// =============================
// 🚀 SERVIDOR
// =============================
const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
    console.log("\n==================================================");
    console.log("   🐾 REFUGIO DE ANIMALES - SERVIDOR");
    console.log("==================================================");
    console.log(`🚀 Servidor:    http://localhost:${PORT}`);
    console.log(`🔐 Modo:        ${process.env.NODE_ENV || "development"}`);
    console.log(`⏰ Inactividad: ${process.env.INACTIVIDAD_MINUTOS || 15} minutos`);
    console.log("==================================================\n");
});
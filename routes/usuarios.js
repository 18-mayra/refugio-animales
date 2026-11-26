// routes/usuarios.js
const express = require("express");
const router = express.Router();
const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcrypt");
const { body, validationResult } = require("express-validator");

const db = require("../db");
const auth = require("../middlewares/authMiddleware");
const role = require("../middlewares/roleMiddleware");
const { loginLimiter } = require("../middlewares/rateLimit");
const enviarCorreo = require("../utils/mailer");
const escapeHtml = require("../utils/escapeHtml");

const SECRET = process.env.JWT_SECRET;
if (!SECRET) throw new Error("Falta JWT_SECRET en el .env");

const MAX_INTENTOS = 5;
const MINUTOS_INACTIVIDAD = parseInt(process.env.INACTIVIDAD_MINUTOS) || 15;
const EMAIL_ADMIN_DESTINO = process.env.ADMIN_EMAIL || "psgm.3112@gmail.com";

// Hash falso: se compara cuando el correo no existe, para que el tiempo de
// respuesta sea igual y no se pueda saber qué correos están registrados.
const DUMMY_HASH = bcrypt.hashSync("contrasena-inexistente", 10);

const generarCodigo = () => crypto.randomInt(100000, 1000000).toString();
const registrarError = (err) => {
  if (err) console.error("⚠️ DB:", err.code || err.message);
};

// ===============================
// REGISTRO
// ===============================
router.post(
  "/registro",
  body("nombre").trim().isLength({ min: 2, max: 60 }).withMessage("El nombre debe tener entre 2 y 60 caracteres"),
  body("email").trim().isEmail().withMessage("Correo inválido").isLength({ max: 120 }).withMessage("Correo demasiado largo"),
  body("password").isLength({ min: 8, max: 72 }).withMessage("La contraseña debe tener entre 8 y 72 caracteres"),
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ mensaje: errors.array()[0].msg });
    }

    try {
      const { nombre, email, password } = req.body;
      const hashedPassword = await bcrypt.hash(password, 10);

      db.query(
        "INSERT INTO usuarios (nombre, email, password, rol, activo) VALUES (?, ?, ?, 'usuario', 1)",
        [nombre, email, hashedPassword],
        (err) => {
          if (err) {
            if (err.code === "ER_DUP_ENTRY") {
              return res.status(400).json({
                mensaje: "El correo electrónico ya está registrado. Por favor, utiliza otro correo o inicia sesión."
              });
            }
            console.error("❌ Error en registro:", err.code);
            return res.status(500).json({ mensaje: "Error registro" });
          }

          res.json({ mensaje: "Usuario registrado correctamente" });

          const htmlBienvenida = `
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #ddd; border-radius: 10px;">
              <h2 style="color: #4CAF50;">🐾 ¡Bienvenido al Refugio de Animales, ${escapeHtml(nombre)}!</h2>
              <p>Gracias por unirte a nuestra comunidad.</p>
              <p>¡Juntos podemos darles un hogar a muchos animalitos!</p>
              <hr>
              <p style="font-size: 12px; color: #666;">Refugio de Animales - Amor sin condiciones</p>
            </div>
          `;

          enviarCorreo(
            email,
            "🐾 ¡Bienvenido al Refugio de Animales!",
            `Hola ${nombre}, gracias por registrarte.`,
            htmlBienvenida
          ).catch((e) => console.error("⚠️ Error email bienvenida:", e));
        }
      );
    } catch (error) {
      console.error("❌ Error en registro:", error.message);
      res.status(500).json({ mensaje: "Error servidor" });
    }
  }
);

// ===============================
// LOGIN PASO 1: correo + contraseña -> envía código
// ===============================
router.post(
  "/login/enviar-codigo",
  loginLimiter,
  body("email").trim().isEmail().withMessage("Email inválido"),
  body("password").isLength({ min: 1, max: 72 }).withMessage("Contraseña inválida"),
  (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ error: errors.array()[0].msg });
    }

    const { email, password } = req.body;

    db.query("SELECT * FROM usuarios WHERE email = ?", [email], async (err, result) => {
      if (err) {
        console.error("❌ Error login:", err.code);
        return res.status(500).json({ mensaje: "Error servidor" });
      }

      const usuario = result[0];

      // Siempre se compara contra un hash (real o falso)
      const match = await bcrypt.compare(password, usuario ? usuario.password : DUMMY_HASH);
      if (!usuario || !match) {
        return res.status(401).json({ mensaje: "Credenciales incorrectas" });
      }

      // El bloqueo se revela solo a quien ya demostró conocer la contraseña
      if (usuario.activo === 0) {
        return res.status(403).json({ mensaje: "Usuario bloqueado" });
      }

      const codigo = generarCodigo();
      const expires = new Date(Date.now() + 10 * 60 * 1000);

      db.query(
        "DELETE FROM codigos_verificacion WHERE user_id = ? AND usado = FALSE",
        [usuario.id],
        (errDel) => {
          registrarError(errDel);

          db.query(
            "INSERT INTO codigos_verificacion (user_id, codigo, expires_at, intentos) VALUES (?, ?, ?, 0)",
            [usuario.id, codigo, expires],
            (err2) => {
              if (err2) {
                console.error("❌ Error guardando código:", err2.code);
                return res.status(500).json({ error: "Error al generar código" });
              }

              res.json({
                mensaje: "Código enviado a tu correo",
                userId: usuario.id,
                expira: expires
              });

              const htmlCodigo = `
                <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #ddd; border-radius: 10px;">
                  <h2 style="color: #4CAF50;">🔐 Código de verificación</h2>
                  <p>Hola <strong>${escapeHtml(usuario.nombre)}</strong>,</p>
                  <p>Tu código de acceso es:</p>
                  <div style="background-color: #f4f4f4; padding: 20px; font-size: 32px; text-align: center; letter-spacing: 5px; border-radius: 5px;">
                    <strong style="color: #4CAF50;">${codigo}</strong>
                  </div>
                  <p>Expira en <strong>10 minutos</strong>.</p>
                  <hr>
                  <p style="font-size: 12px; color: #666;">Refugio de Animales 🐾</p>
                </div>
              `;
              const textoPlano = `CÓDIGO DE VERIFICACIÓN\n\nHola ${usuario.nombre},\n\nTu código es: ${codigo}\n\nExpira en 10 minutos.`;

              const emailDestino = email === "admin@refugio.com" ? EMAIL_ADMIN_DESTINO : email;

              enviarCorreo(emailDestino, "🔐 Código de verificación", textoPlano, htmlCodigo)
                .then((resultado) => {
                  if (!resultado || !resultado.success) {
                    console.error("⚠️ Error enviando código por email");
                  }
                })
                .catch(() => console.error("⚠️ Error inesperado enviando código"));
            }
          );
        }
      );
    });
  }
);

// ===============================
// Completa el login: crea tokens y sesión
// ===============================
function completarLogin(req, res, userId) {
  db.query(
    "SELECT id, nombre, email, rol, activo FROM usuarios WHERE id = ?",
    [userId],
    (err, rows) => {
      if (err || rows.length === 0) {
        return res.status(500).json({ error: "Error al obtener usuario" });
      }

      const usuario = rows[0];
      if (usuario.activo === 0) {
        return res.status(403).json({ error: "Usuario bloqueado" });
      }

      const accessToken = jwt.sign(
        { id: usuario.id, rol: usuario.rol, nombre: usuario.nombre, email: usuario.email },
        SECRET,
        { expiresIn: "24h" }
      );
      const refreshToken = jwt.sign({ id: usuario.id }, SECRET, { expiresIn: "30d" });

      const ip = req.ip || "0.0.0.0";
      const userAgent = (req.headers["user-agent"] || "unknown").slice(0, 255);

      // Refresh token
      db.query("DELETE FROM refresh_tokens WHERE user_id = ?", [usuario.id], (errR) => {
        registrarError(errR);
        db.query(
          "INSERT INTO refresh_tokens (user_id, token, expires_at) VALUES (?, ?, DATE_ADD(NOW(), INTERVAL 30 DAY))",
          [usuario.id, refreshToken],
          registrarError
        );
      });

      // Limpiar sesiones vencidas por inactividad
      db.query(
        "DELETE FROM sesiones WHERE user_id = ? AND created_at < DATE_SUB(NOW(), INTERVAL ? MINUTE)",
        [usuario.id, MINUTOS_INACTIVIDAD],
        registrarError
      );

      // La sesión se guarda ANTES de responder, para que la primera
      // petición del cliente ya la encuentre.
      db.query(
        "INSERT INTO sesiones (user_id, token, ip, user_agent) VALUES (?, ?, ?, ?)",
        [usuario.id, accessToken, ip, userAgent],
        (errS) => {
          if (errS) {
            console.error("❌ Error guardando sesión:", errS.code);
            return res.status(500).json({ error: "No se pudo iniciar la sesión" });
          }

          res.json({
            success: true,
            accessToken,
            refreshToken,
            usuario: {
              id: usuario.id,
              email: usuario.email,
              rol: usuario.rol,
              nombre: usuario.nombre
            }
          });

          const htmlNotificacion = `
            <div style="font-family: Arial, sans-serif; max-width: 600px;">
              <h2 style="color: #4CAF50;">✅ Nuevo inicio de sesión</h2>
              <p>Hola <strong>${escapeHtml(usuario.nombre)}</strong>,</p>
              <p>Se ha iniciado sesión en tu cuenta.</p>
              <p><strong>Fecha:</strong> ${new Date().toLocaleString()}</p>
              <p>Si no fuiste tú, cambia tu contraseña inmediatamente.</p>
            </div>
          `;
          enviarCorreo(usuario.email, "✅ Nuevo inicio de sesión", "Se ha iniciado sesión", htmlNotificacion)
            .catch(() => console.error("⚠️ Error email notificación"));
        }
      );
    }
  );
}

// ===============================
// LOGIN PASO 2: verificar código (máx. 5 intentos)
// ===============================
router.post("/login/verificar-codigo", (req, res) => {
  const userId = parseInt(req.body.userId, 10);
  const codigo = String(req.body.codigo ?? "").trim();

  if (!Number.isInteger(userId) || !/^\d{6}$/.test(codigo)) {
    return res.status(400).json({ error: "Código requerido" });
  }

  db.query(
    `SELECT id, codigo, intentos FROM codigos_verificacion
     WHERE user_id = ? AND usado = FALSE AND expires_at > NOW()
     ORDER BY id DESC LIMIT 1`,
    [userId],
    (err, result) => {
      if (err || result.length === 0) {
        return res.status(401).json({ error: "Código inválido o expirado" });
      }

      const registro = result[0];

      if (registro.intentos >= MAX_INTENTOS) {
        db.query("DELETE FROM codigos_verificacion WHERE id = ?", [registro.id], registrarError);
        return res.status(429).json({ error: "Demasiados intentos. Inicia sesión de nuevo." });
      }

      if (String(registro.codigo) !== codigo) {
        db.query(
          "UPDATE codigos_verificacion SET intentos = intentos + 1 WHERE id = ?",
          [registro.id],
          registrarError
        );
        return res.status(401).json({ error: "Código inválido o expirado" });
      }

      // Marcar como usado de forma atómica: solo una petición puede ganar
      db.query(
        "UPDATE codigos_verificacion SET usado = TRUE WHERE id = ? AND usado = FALSE",
        [registro.id],
        (errU, upd) => {
          if (errU || upd.affectedRows !== 1) {
            return res.status(401).json({ error: "Código inválido o expirado" });
          }
          completarLogin(req, res, userId);
        }
      );
    }
  );
});

// ===============================
// LOGOUT
// ===============================
router.post("/logout", (req, res) => {
  const { refreshToken } = req.body;
  const token = req.headers.authorization?.split(" ")[1];

  if (typeof refreshToken === "string") {
    db.query("DELETE FROM refresh_tokens WHERE token = ?", [refreshToken], registrarError);
  }
  if (token) {
    db.query("DELETE FROM sesiones WHERE token = ?", [token], registrarError);
  }

  res.json({ mensaje: "Logout completo" });
});

// ===============================
// REFRESH TOKEN
// Solo funciona si el usuario sigue activo (dentro del límite de
// inactividad); así no se salta el control de inactividad.
// ===============================
router.post("/refresh", (req, res) => {
  const refreshToken = req.body.refreshToken;
  if (!refreshToken || typeof refreshToken !== "string") {
    return res.status(401).json({ mensaje: "Token requerido" });
  }

  let decoded;
  try {
    decoded = jwt.verify(refreshToken, SECRET, { algorithms: ["HS256"] });
  } catch {
    return res.status(403).json({ mensaje: "Refresh inválido" });
  }

  db.query(
    "SELECT id FROM refresh_tokens WHERE token = ? AND user_id = ? AND expires_at > NOW()",
    [refreshToken, decoded.id],
    (err, result) => {
      if (err || result.length === 0) {
        return res.status(403).json({ mensaje: "Refresh inválido o expirado" });
      }

      db.query(
        "SELECT id FROM sesiones WHERE user_id = ? AND created_at > DATE_SUB(NOW(), INTERVAL ? MINUTE) LIMIT 1",
        [decoded.id, MINUTOS_INACTIVIDAD],
        (err2, activas) => {
          if (err2 || activas.length === 0) {
            return res.status(401).json({
              mensaje: "Sesión expirada por inactividad",
              code: "SESSION_EXPIRED"
            });
          }

          db.query(
            "SELECT id, nombre, email, rol, activo FROM usuarios WHERE id = ?",
            [decoded.id],
            (err3, rows) => {
              if (err3 || rows.length === 0 || rows[0].activo === 0) {
                return res.status(403).json({ mensaje: "Refresh inválido" });
              }

              const u = rows[0];
              const accessToken = jwt.sign(
                { id: u.id, rol: u.rol, nombre: u.nombre, email: u.email },
                SECRET,
                { expiresIn: "24h" }
              );

              db.query(
                "INSERT INTO sesiones (user_id, token, ip, user_agent) VALUES (?, ?, ?, ?)",
                [u.id, accessToken, req.ip || "0.0.0.0", (req.headers["user-agent"] || "unknown").slice(0, 255)],
                (errS) => {
                  if (errS) return res.status(500).json({ mensaje: "Error al renovar sesión" });
                  res.json({ accessToken });
                }
              );
            }
          );
        }
      );
    }
  );
});

// ===============================
// VALIDAR TOKEN
// ===============================
router.get("/token/validar", auth, (req, res) => {
  res.json({ mensaje: "Token válido", usuario: req.usuario });
});

// ===============================
// SESIONES (ADMIN)
// ===============================
router.get("/sessions", auth, role("admin", "superadmin"), (req, res) => {
  const sql = `
    SELECT sesiones.id, sesiones.ip, sesiones.user_agent,
           usuarios.id AS user_id, usuarios.nombre, usuarios.email, usuarios.activo
    FROM sesiones
    JOIN usuarios ON sesiones.user_id = usuarios.id
    ORDER BY sesiones.id DESC
  `;
  db.query(sql, (err, results) => {
    if (err) {
      console.error("❌ Error cargando sesiones:", err.code);
      return res.status(500).json({ mensaje: "Error" });
    }
    res.json(results);
  });
});

// ===============================
// BLOQUEAR USUARIO (ADMIN)
// ===============================
router.put("/bloquear/:id", auth, role("admin", "superadmin"), (req, res) => {
  const userId = parseInt(req.params.id, 10);

  if (!Number.isInteger(userId)) {
    return res.status(400).json({ mensaje: "ID inválido" });
  }
  if (userId === req.usuario.id) {
    return res.status(400).json({ mensaje: "No puedes bloquearte a ti mismo" });
  }

  db.query("SELECT rol FROM usuarios WHERE id = ?", [userId], (err, rows) => {
    if (err) return res.status(500).json({ mensaje: "Error bloquear" });
    if (rows.length === 0) return res.status(404).json({ mensaje: "Usuario no encontrado" });

    const rolObjetivo = rows[0].rol;
    const protegido =
      rolObjetivo === "superadmin" ||
      (rolObjetivo === "admin" && req.usuario.rol !== "superadmin");

    if (protegido) {
      return res.status(403).json({ mensaje: "No puedes bloquear a este usuario" });
    }

    db.query("UPDATE usuarios SET activo = 0 WHERE id = ?", [userId], (err2) => {
      if (err2) return res.status(500).json({ mensaje: "Error bloquear" });

      db.query("DELETE FROM sesiones WHERE user_id = ?", [userId], registrarError);
      db.query("DELETE FROM refresh_tokens WHERE user_id = ?", [userId], registrarError);

      res.json({ mensaje: "Usuario bloqueado" });
    });
  });
});

// ===============================
// LISTAR USUARIOS (ADMIN)
// ===============================
router.get("/todos", auth, role("admin", "superadmin"), (req, res) => {
  db.query("SELECT id, nombre, email, activo, rol FROM usuarios", (err, results) => {
    if (err) {
      console.error("❌ Error cargando usuarios:", err.code);
      return res.status(500).json({ mensaje: "Error" });
    }
    res.json(results);
  });
});

module.exports = router;
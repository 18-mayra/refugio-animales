// routes/passwordRoutes.js - Recuperación de contraseña con código de 6 dígitos
const express = require("express");
const router = express.Router();
const crypto = require("crypto");
const bcrypt = require("bcrypt");
const db = require("../db");
const enviarCorreo = require("../utils/mailer");
const escapeHtml = require("../utils/escapeHtml");

const MAX_INTENTOS = 5;
const MENSAJE_GENERICO = "Si el correo está registrado, recibirás un código de 6 dígitos";

const generarCodigo = () => crypto.randomInt(100000, 1000000).toString();
const registrarError = (err) => {
  if (err) console.error("⚠️ DB:", err.code || err.message);
};

// ===============================
// ENVIAR CÓDIGO DE RECUPERACIÓN
// La respuesta es idéntica exista o no la cuenta.
// ===============================
router.post("/recuperar", (req, res) => {
  const email = typeof req.body.email === "string" ? req.body.email.trim() : "";

  if (!email || email.length > 120) {
    return res.status(400).json({ message: "Email requerido" });
  }

  db.query(
    "SELECT id, nombre, email, activo FROM usuarios WHERE email = ?",
    [email],
    (err, result) => {
      if (err) {
        console.error("❌ Error recuperar:", err.code);
        return res.status(500).json({ message: "Error del servidor" });
      }

      // Se responde igual en todos los casos
      res.json({ message: MENSAJE_GENERICO });

      if (result.length === 0 || result[0].activo === 0) return;

      const user = result[0];
      const codigo = generarCodigo();
      const expires = new Date(Date.now() + 15 * 60 * 1000);

      db.query("DELETE FROM password_resets WHERE user_id = ?", [user.id], (errDel) => {
        registrarError(errDel);

        db.query(
          "INSERT INTO password_resets (user_id, token, expires_at, intentos) VALUES (?, ?, ?, 0)",
          [user.id, codigo, expires],
          (err2) => {
            if (err2) return registrarError(err2);

            const htmlMensaje = `
              <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #ddd; border-radius: 10px;">
                <h2 style="color: #4CAF50;">🐾 Refugio de Animales</h2>
                <h3>🔐 Recuperación de contraseña</h3>
                <p>Hola <strong>${escapeHtml(user.nombre || user.email)}</strong>,</p>
                <p>Recibimos una solicitud para restablecer tu contraseña.</p>
                <p>Tu código de verificación es:</p>
                <div style="background-color: #f4f4f4; padding: 15px; font-size: 32px; text-align: center; letter-spacing: 5px; border-radius: 5px;">
                  <strong style="color: #4CAF50;">${codigo}</strong>
                </div>
                <p>Este código expira en <strong>15 minutos</strong>.</p>
                <p>Si no solicitaste esto, ignora este mensaje.</p>
                <hr>
                <p style="font-size: 12px; color: #666;">Refugio de Animales 🐾</p>
              </div>
            `;

            enviarCorreo(user.email, "🔐 Código de recuperación", `Tu código es: ${codigo}`, htmlMensaje)
              .then((r) => {
                if (!r || !r.success) console.error("❌ No se pudo enviar el código de recuperación");
              })
              .catch(() => console.error("❌ Error inesperado enviando código de recuperación"));
          }
        );
      });
    }
  );
});

// ===============================
// VERIFICAR CÓDIGO Y RESTABLECER CONTRASEÑA
// Recibe: email, codigo, password
// ===============================
router.post("/reset", (req, res) => {
  const email = typeof req.body.email === "string" ? req.body.email.trim() : "";
  const codigo = String(req.body.codigo ?? "").trim();
  const password = typeof req.body.password === "string" ? req.body.password : "";

  if (!email || !/^\d{6}$/.test(codigo)) {
    return res.status(400).json({ message: "Código y correo requeridos" });
  }
  if (password.length < 8 || password.length > 72) {
    return res.status(400).json({ message: "La contraseña debe tener entre 8 y 72 caracteres" });
  }

  db.query("SELECT id, email FROM usuarios WHERE email = ?", [email], (e1, users) => {
    if (e1 || users.length === 0) {
      return res.status(400).json({ message: "Código inválido o expirado" });
    }
    const user = users[0];

    db.query(
      "SELECT id, token, intentos FROM password_resets WHERE user_id = ? AND expires_at > NOW() ORDER BY id DESC LIMIT 1",
      [user.id],
      async (e2, result) => {
        if (e2 || result.length === 0) {
          return res.status(400).json({ message: "Código inválido o expirado" });
        }
        const reg = result[0];

        if (reg.intentos >= MAX_INTENTOS) {
          db.query("DELETE FROM password_resets WHERE user_id = ?", [user.id], registrarError);
          return res.status(429).json({ message: "Demasiados intentos. Solicita un código nuevo." });
        }

        if (String(reg.token) !== codigo) {
          db.query("UPDATE password_resets SET intentos = intentos + 1 WHERE id = ?", [reg.id], registrarError);
          return res.status(400).json({ message: "Código inválido o expirado" });
        }

        try {
          const hashed = await bcrypt.hash(password, 10);

          db.query("UPDATE usuarios SET password = ? WHERE id = ?", [hashed, user.id], (e3) => {
            if (e3) return res.status(500).json({ message: "Error actualizando contraseña" });

            // El código solo sirve una vez y se cierran las sesiones anteriores
            db.query("DELETE FROM password_resets WHERE user_id = ?", [user.id], registrarError);
            db.query("DELETE FROM sesiones WHERE user_id = ?", [user.id], registrarError);
            db.query("DELETE FROM refresh_tokens WHERE user_id = ?", [user.id], registrarError);

            const html = `
              <div style="font-family: Arial, sans-serif; max-width: 600px;">
                <h2 style="color: #4CAF50;">✅ Contraseña actualizada</h2>
                <p>Tu contraseña ha sido actualizada correctamente.</p>
                <p>Si no realizaste este cambio, contacta con el refugio inmediatamente.</p>
                <hr>
                <p>Refugio de Animales 🐾</p>
              </div>
            `;
            enviarCorreo(user.email, "✅ Contraseña actualizada", "Tu contraseña ha sido actualizada", html)
              .catch(() => console.error("⚠️ Error email confirmación"));

            res.json({ message: "Contraseña actualizada correctamente" });
          });
        } catch (error) {
          console.error("❌ Error en reset:", error.message);
          res.status(500).json({ message: "Error del servidor" });
        }
      }
    );
  });
});

module.exports = router;
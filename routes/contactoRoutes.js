// routes/contactoRoutes.js - Formulario de contacto
const express = require("express");
const router = express.Router();
const db = require("../db");
const enviarCorreo = require("../utils/mailer");
const escapeHtml = require("../utils/escapeHtml");

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const EMAIL_ADMIN = process.env.ADMIN_EMAIL || process.env.EMAIL_USER || "psgm.3112@gmail.com";

const limpiar = (valor, max) =>
  valor === null || valor === undefined || typeof valor === "object"
    ? ""
    : String(valor).trim().slice(0, max);

// ===============================
// ENVIAR MENSAJE DE CONTACTO (público, con límite por IP en server.js)
// ===============================
router.post("/", async (req, res) => {
  const nombre = limpiar(req.body.nombre, 100);
  const email = limpiar(req.body.email, 120);
  const telefono = limpiar(req.body.telefono, 30);
  const mensaje = limpiar(req.body.mensaje, 1000);

  if (!nombre || !email || !mensaje) {
    return res.status(400).json({ error: "Nombre, email y mensaje son requeridos" });
  }
  if (!EMAIL_REGEX.test(email)) {
    return res.status(400).json({ error: "Correo electrónico inválido" });
  }

  try {
    db.query(
      "INSERT INTO contactos (nombre, email, telefono, mensaje, fecha) VALUES (?, ?, ?, ?, NOW())",
      [nombre, email, telefono || null, mensaje],
      (err) => {
        if (err) console.error("❌ Error guardando contacto:", err.code);
      }
    );

    const mensajeHtml = escapeHtml(mensaje).replace(/\n/g, "<br>");

    const htmlAdmin = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #ddd; border-radius: 10px;">
        <h2 style="color: #4CAF50;">📬 NUEVO MENSAJE DE CONTACTO</h2>
        <div style="background-color: #f4f4f4; padding: 15px; border-radius: 5px;">
          <p><strong>👤 Nombre:</strong> ${escapeHtml(nombre)}</p>
          <p><strong>📧 Email:</strong> ${escapeHtml(email)}</p>
          <p><strong>📱 Teléfono:</strong> ${escapeHtml(telefono) || "No especificado"}</p>
          <p><strong>💬 Mensaje:</strong></p>
          <p style="background-color: white; padding: 10px; border-radius: 5px;">${mensajeHtml}</p>
        </div>
        <p style="font-size: 12px; color: #666; margin-top: 20px;">📅 Fecha: ${new Date().toLocaleString()}</p>
        <hr>
        <p style="font-size: 12px;">Refugio de Animales - Sistema de contacto</p>
      </div>
    `;

    const htmlUsuario = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #ddd; border-radius: 10px;">
        <h2 style="color: #4CAF50;">✅ ¡Mensaje recibido!</h2>
        <p>Hola <strong>${escapeHtml(nombre)}</strong>,</p>
        <p>Gracias por contactarnos. Hemos recibido tu mensaje y nos pondremos en contacto contigo pronto.</p>
        <div style="background-color: #f4f4f4; padding: 15px; border-radius: 5px; margin: 15px 0;">
          <p><strong>📝 Tu mensaje:</strong></p>
          <p>"${mensajeHtml}"</p>
        </div>
        <hr>
        <p style="font-size: 12px; color: #666;">🐾 Refugio de Animales - Amor sin condiciones</p>
      </div>
    `;

    const fallo = () => ({ success: false });

    const [resultadoAdmin, resultadoUsuario] = await Promise.all([
      enviarCorreo(
        EMAIL_ADMIN,
        `📧 Nuevo mensaje de contacto de ${nombre.replace(/[\r\n]/g, " ")}`,
        `Nuevo mensaje de ${nombre}`,
        htmlAdmin
      ).catch(fallo),
      enviarCorreo(
        email,
        "✅ Hemos recibido tu mensaje - Refugio de Animales",
        "Hemos recibido tu mensaje",
        htmlUsuario
      ).catch(fallo)
    ]);

    if (!resultadoAdmin?.success) console.error("❌ Error al enviar correo al admin");
    if (!resultadoUsuario?.success) console.error("❌ Error al enviar confirmación al usuario");

    res.json({
      mensaje: "Mensaje enviado correctamente. Te contactaremos pronto.",
      adminNotificado: !!resultadoAdmin?.success,
      usuarioNotificado: !!resultadoUsuario?.success
    });
  } catch (error) {
    console.error("❌ Error en contacto:", error.message);
    res.status(500).json({ error: "Error al enviar el mensaje. Intenta más tarde." });
  }
});

module.exports = router;
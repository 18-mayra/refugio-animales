// routes/adopciones.js
const express = require("express");
const router = express.Router();
const db = require("../db");
const auth = require("../middlewares/authMiddleware");
const role = require("../middlewares/roleMiddleware");
const auditoria = require("../middlewares/auditoria");
const enviarCorreo = require("../utils/mailer");
const escapeHtml = require("../utils/escapeHtml");

const dbp = db.promise();

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const EMAIL_ADMIN = process.env.ADMIN_EMAIL || process.env.EMAIL_USER || "psgm.3112@gmail.com";

// Limpia un valor de texto: sin objetos, sin espacios sobrantes, con largo máximo
const limpiar = (valor, max) =>
  valor === null || valor === undefined || typeof valor === "object"
    ? ""
    : String(valor).trim().slice(0, max);

// Envía un correo sin romper la petición si falla
const notificar = (para, asunto, texto, html) =>
  enviarCorreo(para, asunto, texto, html).catch(() =>
    console.error("⚠️ Error enviando correo:", asunto)
  );

// ===============================
// 📝 CREAR SOLICITUD
// ===============================
router.post("/", auth, auditoria, async (req, res) => {
  try {
    const animal_id = parseInt(req.body.animal_id, 10);
    const nombre = limpiar(req.body.nombre, 100);
    const email = limpiar(req.body.email, 120);
    const telefono = limpiar(req.body.telefono, 30);
    const direccion = limpiar(req.body.direccion, 200);
    const mensaje = limpiar(req.body.mensaje, 1000);
    const tieneMascotas = limpiar(req.body.tieneMascotas, 20) || "no";
    const tipoVivienda = limpiar(req.body.tipoVivienda, 30) || "casa";
    const usuario_id = req.usuario.id;

    if (!Number.isInteger(animal_id) || !nombre || !email || !telefono) {
      return res.status(400).json({ error: "Faltan campos obligatorios" });
    }
    if (!EMAIL_REGEX.test(email)) {
      return res.status(400).json({ error: "Correo electrónico inválido" });
    }

    const [animales] = await dbp.query(
      "SELECT estado, nombre FROM animales WHERE id = ?",
      [animal_id]
    );
    if (animales.length === 0) {
      return res.status(404).json({ error: "Animal no existe" });
    }
    if (animales[0].estado !== "Disponible") {
      return res.status(400).json({ error: "No disponible" });
    }
    const nombreAnimal = animales[0].nombre;

    // Evitar solicitudes duplicadas
    const [duplicadas] = await dbp.query(
      "SELECT id FROM adopciones WHERE usuario_id = ? AND animal_id = ? AND estado = 'pendiente' LIMIT 1",
      [usuario_id, animal_id]
    );
    if (duplicadas.length > 0) {
      return res.status(400).json({ error: "Ya tienes una solicitud pendiente para este animal" });
    }

    const [result] = await dbp.query(
      `INSERT INTO adopciones
       (usuario_id, animal_id, nombre, email, telefono, direccion, mensaje, tiene_mascotas, tipo_vivienda, estado, fecha_solicitud)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pendiente', NOW())`,
      [
        usuario_id,
        animal_id,
        nombre,
        email,
        telefono,
        direccion || null,
        mensaje || null,
        tieneMascotas,
        tipoVivienda
      ]
    );

    res.json({ mensaje: "Solicitud enviada", id: result.insertId });

    // 📧 Correos en segundo plano (todo el texto del usuario va escapado)
    const htmlUsuario = `
      <div style="font-family: Arial, sans-serif; max-width: 600px;">
        <h2 style="color: #4CAF50;">📋 Solicitud de adopción recibida</h2>
        <p>Hola <strong>${escapeHtml(nombre)}</strong>,</p>
        <p>Hemos recibido tu solicitud para adoptar a <strong>${escapeHtml(nombreAnimal)}</strong>.</p>
        <p>Estado: <strong style="color: orange;">Pendiente de revisión</strong></p>
        <p>Te contactaremos pronto.</p>
        <hr>
        <p>Refugio de Animales 🐾</p>
      </div>
    `;
    notificar(
      email,
      "📋 Solicitud de adopción recibida",
      `Hemos recibido tu solicitud para ${nombreAnimal}`,
      htmlUsuario
    );

    const htmlAdmin = `
      <div style="font-family: Arial, sans-serif;">
        <h2>🆕 Nueva solicitud de adopción</h2>
        <p><strong>Animal:</strong> ${escapeHtml(nombreAnimal)}</p>
        <p><strong>Solicitante:</strong> ${escapeHtml(nombre)}</p>
        <p><strong>Email:</strong> ${escapeHtml(email)}</p>
        <p><strong>Teléfono:</strong> ${escapeHtml(telefono)}</p>
        <p><strong>Mensaje:</strong> ${escapeHtml(mensaje).replace(/\n/g, "<br>")}</p>
      </div>
    `;
    notificar(
      EMAIL_ADMIN,
      "🆕 Nueva solicitud de adopción",
      `Nueva solicitud para ${nombreAnimal}`,
      htmlAdmin
    );
  } catch (error) {
    console.error("❌ Error creando solicitud:", error.code || error.message);
    if (!res.headersSent) res.status(500).json({ error: "Error servidor" });
  }
});

// ===============================
// 📋 MIS SOLICITUDES
// ===============================
router.get("/mis-solicitudes", auth, (req, res) => {
  db.query(
    `SELECT a.*, ani.nombre AS animal_nombre, ani.imagen_url
     FROM adopciones a
     JOIN animales ani ON a.animal_id = ani.id
     WHERE a.usuario_id = ?
     ORDER BY a.fecha_solicitud DESC`,
    [req.usuario.id],
    (err, results) => {
      if (err) return res.status(500).json({ error: "Error" });
      res.json(results);
    }
  );
});

// ===============================
// 👑 TODAS (ADMIN)
// ===============================
router.get("/", auth, role("admin", "superadmin"), (req, res) => {
  db.query(
    `SELECT a.*, u.nombre AS usuario_nombre, u.email AS usuario_email,
            ani.nombre AS animal_nombre, ani.id AS animal_id
     FROM adopciones a
     JOIN usuarios u ON a.usuario_id = u.id
     JOIN animales ani ON a.animal_id = ani.id
     ORDER BY a.fecha_solicitud DESC`,
    (err, results) => {
      if (err) {
        console.error("❌ Error listando adopciones:", err.code);
        return res.status(500).json({ error: "Error" });
      }
      res.json(results);
    }
  );
});

// ===============================
// Datos de una adopción para el correo de respuesta
// ===============================
async function obtenerAdopcion(id) {
  const [rows] = await dbp.query(
    `SELECT a.id, a.estado, a.animal_id,
            u.email AS user_email, u.nombre AS user_nombre,
            ani.nombre AS animal_nombre
     FROM adopciones a
     JOIN usuarios u ON a.usuario_id = u.id
     JOIN animales ani ON a.animal_id = ani.id
     WHERE a.id = ?`,
    [id]
  );
  return rows[0] || null;
}

// ===============================
// ✅ APROBAR ADOPCIÓN
// ===============================
router.put("/aprobar/:id", auth, role("admin", "superadmin"), auditoria, async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id)) return res.status(400).json({ error: "ID inválido" });

  try {
    const adopcion = await obtenerAdopcion(id);
    if (!adopcion) return res.status(404).json({ error: "Solicitud no encontrada" });

    // Solo se puede aprobar una solicitud pendiente (evita correos repetidos)
    const [upd] = await dbp.query(
      "UPDATE adopciones SET estado = 'aprobado' WHERE id = ? AND estado = 'pendiente'",
      [id]
    );
    if (upd.affectedRows === 0) {
      return res.status(400).json({ error: "La solicitud ya fue procesada" });
    }

    await dbp.query("UPDATE animales SET estado = 'Adoptado' WHERE id = ?", [adopcion.animal_id]);

    res.json({ mensaje: "Adopción aprobada", exito: true });

    const html = `
      <div style="font-family: Arial, sans-serif; max-width: 600px;">
        <h2 style="color: #4CAF50;">🎉 ¡Adopción aprobada!</h2>
        <p>Hola <strong>${escapeHtml(adopcion.user_nombre)}</strong>,</p>
        <p>¡Excelentes noticias! Tu solicitud para adoptar a <strong>${escapeHtml(adopcion.animal_nombre)}</strong> ha sido <strong style="color: green;">APROBADA</strong>.</p>
        <p>Pronto nos pondremos en contacto para coordinar la entrega.</p>
        <hr>
        <p style="font-size: 12px;">Refugio de Animales 🐾</p>
      </div>
    `;
    notificar(
      adopcion.user_email,
      "🎉 ¡Adopción aprobada!",
      `Felicidades, tu adopción de ${adopcion.animal_nombre} fue aprobada`,
      html
    );
  } catch (error) {
    console.error("❌ Error aprobando:", error.code || error.message);
    if (!res.headersSent) res.status(500).json({ error: "Error al aprobar" });
  }
});

// ===============================
// ❌ RECHAZAR ADOPCIÓN
// ===============================
router.put("/rechazar/:id", auth, role("admin", "superadmin"), auditoria, async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id)) return res.status(400).json({ error: "ID inválido" });

  try {
    const adopcion = await obtenerAdopcion(id);
    if (!adopcion) return res.status(404).json({ error: "Solicitud no encontrada" });

    const [upd] = await dbp.query(
      "UPDATE adopciones SET estado = 'rechazado' WHERE id = ? AND estado = 'pendiente'",
      [id]
    );
    if (upd.affectedRows === 0) {
      return res.status(400).json({ error: "La solicitud ya fue procesada" });
    }

    res.json({ mensaje: "Adopción rechazada", exito: true });

    const html = `
      <div style="font-family: Arial, sans-serif; max-width: 600px;">
        <h2 style="color: #f44336;">📝 Actualización de tu solicitud</h2>
        <p>Hola <strong>${escapeHtml(adopcion.user_nombre)}</strong>,</p>
        <p>Lamentamos informarte que tu solicitud para adoptar a <strong>${escapeHtml(adopcion.animal_nombre)}</strong> no fue aceptada.</p>
        <p>Te invitamos a conocer otros animales disponibles en nuestro sitio.</p>
        <hr>
        <p style="font-size: 12px;">Refugio de Animales 🐾</p>
      </div>
    `;
    notificar(
      adopcion.user_email,
      "📝 Actualización de tu solicitud de adopción",
      `Tu solicitud para ${adopcion.animal_nombre} no fue aceptada`,
      html
    );
  } catch (error) {
    console.error("❌ Error rechazando:", error.code || error.message);
    if (!res.headersSent) res.status(500).json({ error: "Error al rechazar" });
  }
});

module.exports = router;
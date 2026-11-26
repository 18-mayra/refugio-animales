// middlewares/auditoria.js
// Registra cada acción en la tabla auditoria.

const db = require("../db");

function auditoria(req, res, next) {
  const originalJson = res.json;

  res.json = function (data) {
    const esError = res.statusCode >= 400 || (data && data.error);
    const resultado = esError ? "ERROR" : "EXITO";

    const usuarioId = req.usuario?.id || null;
    const usuarioEmail = req.usuario?.email || req.usuario?.nombre || null;

    // req.ip respeta "trust proxy"; x-forwarded-for directo se puede falsificar
    const ip = req.ip || "unknown";
    const userAgent = (req.headers["user-agent"] || "").slice(0, 255) || null;

    // Sin query string: puede contener datos sensibles
    const ruta = req.originalUrl.split("?")[0];
    const accion = `${req.method} ${ruta}`.slice(0, 100);
    const detalles = `${req.method} ${ruta} - Status: ${res.statusCode} - ${resultado}`;

    db.query(
      `INSERT INTO auditoria
       (usuario_id, usuario_email, accion, ip, user_agent, detalles, fecha)
       VALUES (?, ?, ?, ?, ?, ?, NOW())`,
      [usuarioId, usuarioEmail, accion, ip, userAgent, detalles],
      (err) => {
        if (err) console.error("❌ ERROR AUDITORIA:", err.code);
      }
    );

    return originalJson.call(this, data);
  };

  next();
}

module.exports = auditoria;
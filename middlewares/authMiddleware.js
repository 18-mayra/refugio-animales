// middlewares/authMiddleware.js
// Verifica JWT + sesión en BD + control de inactividad + usuario activo.
// Las rutas públicas simplemente NO usan este middleware.

const jwt = require("jsonwebtoken");
const pool = require("../db");

const SECRET = process.env.JWT_SECRET;
if (!SECRET) throw new Error("Falta JWT_SECRET en el .env");

const TIEMPO_INACTIVIDAD_MINUTOS = parseInt(process.env.INACTIVIDAD_MINUTOS) || 15;
const LIMITE_SEGUNDOS = TIEMPO_INACTIVIDAD_MINUTOS * 60;

module.exports = async (req, res, next) => {
  try {
    // 1. Header Authorization
    const authHeader = req.headers["authorization"];
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ error: "No autorizado - sin token" });
    }

    // 2. Token
    const token = authHeader.split(" ")[1];
    if (!token || token === "null" || token === "undefined") {
      return res.status(401).json({ error: "Token vacío o inválido" });
    }

    // 3. Firma y expiración
    const decoded = jwt.verify(token, SECRET, { algorithms: ["HS256"] });
    if (!decoded.id) {
      return res.status(403).json({ error: "Token inválido - sin ID" });
    }

    const db = pool.promise();

    // 4. Sesión activa. La inactividad se calcula en MySQL para evitar
    //    diferencias de zona horaria entre Node y la base de datos.
    const [sesiones] = await db.query(
      `SELECT id, TIMESTAMPDIFF(SECOND, created_at, NOW()) AS segundos_inactivo
       FROM sesiones
       WHERE user_id = ? AND token = ?`,
      [decoded.id, token]
    );

    if (sesiones.length === 0) {
      return res.status(401).json({
        error: "Sesión no válida - inicia sesión nuevamente",
        code: "SESSION_NOT_FOUND"
      });
    }

    const sesion = sesiones[0];

    if (sesion.segundos_inactivo > LIMITE_SEGUNDOS) {
      await db.query("DELETE FROM sesiones WHERE id = ?", [sesion.id]);
      return res.status(401).json({
        error: `Sesión expirada por inactividad (${TIEMPO_INACTIVIDAD_MINUTOS} minutos)`,
        code: "SESSION_EXPIRED"
      });
    }

    // 5. El usuario debe existir y estar activo; el rol se toma de la BD
    const [usuarios] = await db.query(
      "SELECT id, nombre, email, rol, activo FROM usuarios WHERE id = ?",
      [decoded.id]
    );

    if (usuarios.length === 0 || !usuarios[0].activo) {
      await db.query("DELETE FROM sesiones WHERE id = ?", [sesion.id]);
      return res.status(401).json({
        error: "Cuenta no disponible",
        code: "USER_DISABLED"
      });
    }

    // 6. Renovar la última actividad
    await db.query("UPDATE sesiones SET created_at = NOW() WHERE id = ?", [sesion.id]);

    req.usuario = {
      id: usuarios[0].id,
      rol: usuarios[0].rol,
      nombre: usuarios[0].nombre || "Usuario",
      email: usuarios[0].email
    };

    next();
  } catch (error) {
    if (error.name === "TokenExpiredError") {
      return res.status(401).json({
        error: "Token expirado - inicia sesión nuevamente",
        code: "TOKEN_EXPIRED"
      });
    }

    if (error.name === "JsonWebTokenError") {
      return res.status(403).json({
        error: "Token inválido",
        code: "INVALID_TOKEN"
      });
    }

    console.error("❌ Error en authMiddleware:", error.message);
    return res.status(500).json({ error: "Error interno de autenticación" });
  }
};
// middlewares/roleMiddleware.js
module.exports = (...rolesPermitidos) => {
  return (req, res, next) => {
    const usuario = req.usuario;

    if (!usuario) {
      return res.status(401).json({ error: "No autenticado" });
    }

    if (rolesPermitidos.length === 0 || rolesPermitidos.includes(usuario.rol)) {
      return next();
    }

    console.warn(`⛔ Acceso denegado: usuario ${usuario.id} (rol ${usuario.rol}) intentó ${req.method} ${req.originalUrl.split("?")[0]}`);
    return res.status(403).json({ error: "No tienes permisos para realizar esta acción" });
  };
};
// middlewares/rateLimit.js
const rateLimit = require("express-rate-limit");

const base = { standardHeaders: true, legacyHeaders: false };

const mensaje = (texto) => ({ error: texto, mensaje: texto, message: texto });

// Login paso 1 (correo + contraseña): 5 por minuto por IP
const loginLimiter = rateLimit({
  ...base,
  windowMs: 60 * 1000,
  max: 5,
  message: mensaje("Demasiados intentos, intenta en 1 minuto")
});

// Códigos de verificación y recuperación de contraseña
const codigoLimiter = rateLimit({
  ...base,
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: mensaje("Demasiados intentos, intenta de nuevo en unos minutos")
});

// Registro de cuentas
const registroLimiter = rateLimit({
  ...base,
  windowMs: 60 * 60 * 1000,
  max: 10,
  message: mensaje("Demasiados registros desde esta red, intenta más tarde")
});

// Formulario de contacto (público)
const contactoLimiter = rateLimit({
  ...base,
  windowMs: 60 * 60 * 1000,
  max: 5,
  message: mensaje("Has enviado demasiados mensajes, intenta más tarde")
});

// MFA (ya no se usa, se deja por compatibilidad)
const mfaLimiter = rateLimit({
  ...base,
  windowMs: 60 * 1000,
  max: 3,
  message: mensaje("Demasiados intentos de código")
});

module.exports = {
  loginLimiter,
  codigoLimiter,
  registroLimiter,
  contactoLimiter,
  mfaLimiter
};
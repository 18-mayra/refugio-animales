// routes/animales.js
const express = require("express");
const router = express.Router();
const db = require("../db");
const auth = require("../middlewares/authMiddleware");
const role = require("../middlewares/roleMiddleware");

const soloAdmin = [auth, role("admin", "superadmin")];

const TIPOS = ["Perro", "Gato"];
const ESTADOS = ["Disponible", "Adoptado"];

const str = (v) => (typeof v === "string" ? v.trim() : "");
const texto = (v, max) => {
  const t = String(v ?? "").trim();
  return t === "" ? null : t.slice(0, max);
};

function validarAnimal(body, { parcial = false } = {}) {
  const datos = {};
  const presente = (k) => k in body && (body[k] === null || typeof body[k] !== "object");

  if (!parcial || presente("tipo")) {
    if (!TIPOS.includes(body.tipo)) return { error: "Tipo inválido (Perro o Gato)" };
    datos.tipo = body.tipo;
  }

  if (!parcial || presente("nombre")) {
    const nombre = texto(body.nombre, 100);
    if (!nombre) return { error: "El nombre es requerido" };
    datos.nombre = nombre;
  }

  if (presente("edad")) {
    if (body.edad === null || body.edad === "") {
      datos.edad = null;
    } else {
      const edad = Number(body.edad);
      if (!Number.isFinite(edad) || edad < 0 || edad > 40) return { error: "Edad inválida" };
      datos.edad = edad;
    }
  }

  const campos = { raza: 100, comportamiento: 500, vacunas: 500, enfermedades: 500, descripcion: 2000 };
  for (const [campo, max] of Object.entries(campos)) {
    if (presente(campo)) datos[campo] = texto(body[campo], max);
  }

  if (presente("estado")) {
    if (!ESTADOS.includes(body.estado)) return { error: "Estado inválido" };
    datos.estado = body.estado;
  }

  if (presente("imagen_url")) {
    const url = texto(body.imagen_url, 300);
    if (url && !/^(\/|img\/|https?:\/\/)/i.test(url)) return { error: "Ruta de imagen inválida" };
    datos.imagen_url = url;
  }

  return { datos };
}

/* ======================
   OBTENER TODOS (PÚBLICO)
====================== */
router.get("/", (req, res) => {
  const tipo = str(req.query.tipo);
  const estado = str(req.query.estado);
  const busqueda = str(req.query.busqueda).slice(0, 60);
  const edad = str(req.query.edad);
  const paginado = str(req.query.limit) !== "";

  const where = ["1=1"];
  const params = [];

  if (tipo && tipo !== "todos") {
    where.push("tipo = ?");
    params.push(tipo);
  }
  if (estado && estado !== "todos") {
    where.push("estado = ?");
    params.push(estado);
  }
  if (busqueda) {
    where.push("(nombre LIKE ? OR raza LIKE ?)");
    params.push(`%${busqueda}%`, `%${busqueda}%`);
  }
  if (edad) {
    const [min, max] = edad.split("-").map((n) => parseInt(n, 10));
    if (Number.isInteger(min) && Number.isInteger(max)) {
      where.push("edad BETWEEN ? AND ?");
      params.push(min, max);
    }
  }

  const condiciones = where.join(" AND ");

  if (!paginado) {
    // ✅ CORREGIDO: Quitamos el return antes de db.query
    db.query(
      `SELECT * FROM animales WHERE ${condiciones} ORDER BY id DESC`,
      params,
      (err, rows) => {
        if (err) {
          console.error("❌ Error en consulta de animales:", err.code);
          return res.status(500).json({ error: "Error al obtener animales" });
        }
        res.json(rows);
      }
    );
    return; // Evitamos que siga al código de paginación
  }

  const pageNum = Math.max(parseInt(req.query.page, 10) || 1, 1);
  const limitNum = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 200);
  const offset = (pageNum - 1) * limitNum;

  db.query(
    `SELECT * FROM animales WHERE ${condiciones} ORDER BY id DESC LIMIT ? OFFSET ?`,
    [...params, limitNum, offset],
    (err, rows) => {
      if (err) {
        console.error("❌ Error en consulta de animales:", err.code);
        return res.status(500).json({ error: "Error al obtener animales" });
      }

      db.query(
        `SELECT COUNT(*) AS total FROM animales WHERE ${condiciones}`,
        params,
        (err2, countResult) => {
          if (err2) return res.status(500).json({ error: "Error al contar" });
          res.json({
            animales: rows,
            total: countResult[0].total,
            page: pageNum,
            limit: limitNum,
            totalPages: Math.ceil(countResult[0].total / limitNum)
          });
        }
      );
    }
  );
});

/* ======================
   GALERÍA (PÚBLICO)
====================== */
router.get("/galeria", (req, res) => {
  const tipo = str(req.query.tipo);
  const estado = str(req.query.estado);

  let sql = "SELECT id, nombre, tipo, edad, raza, estado, descripcion, imagen_url FROM animales WHERE 1=1";
  const params = [];

  if (tipo && tipo !== "todos") {
    sql += " AND tipo = ?";
    params.push(tipo === "perros" ? "Perro" : tipo === "gatos" ? "Gato" : tipo);
  }
  if (estado && estado !== "todos") {
    sql += " AND estado = ?";
    params.push(estado);
  }
  sql += " ORDER BY id DESC";

  db.query(sql, params, (err, rows) => {
    if (err) {
      console.error("❌ Error en galería:", err.code);
      return res.status(500).json({ error: "Error al obtener galería" });
    }
    res.json(rows);
  });
});

/* ======================
   ESTADÍSTICAS (PÚBLICO)
====================== */
router.get("/stats/resumen", (req, res) => {
  const sql = `
    SELECT
      COUNT(*) AS total,
      SUM(CASE WHEN tipo = 'Perro' THEN 1 ELSE 0 END) AS perros,
      SUM(CASE WHEN tipo = 'Gato' THEN 1 ELSE 0 END) AS gatos,
      SUM(CASE WHEN estado = 'Disponible' THEN 1 ELSE 0 END) AS disponibles,
      SUM(CASE WHEN estado = 'Adoptado' THEN 1 ELSE 0 END) AS adoptados
    FROM animales
  `;
  db.query(sql, (err, rows) => {
    if (err) {
      console.error("❌ Error en estadísticas:", err.code);
      return res.status(500).json({ error: "Error al obtener estadísticas" });
    }
    res.json(rows[0]);
  });
});

/* ======================
   OBTENER POR ID (PÚBLICO)
====================== */
router.get("/:id", (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id)) return res.status(400).json({ error: "ID inválido" });

  db.query("SELECT * FROM animales WHERE id = ?", [id], (err, rows) => {
    if (err) {
      console.error("❌ Error obteniendo animal:", err.code);
      return res.status(500).json({ error: "Error al obtener animal" });
    }
    if (rows.length === 0) return res.status(404).json({ error: "Animal no encontrado" });
    res.json(rows[0]);
  });
});

/* ======================
   AGREGAR (SOLO ADMIN)
====================== */
router.post("/", soloAdmin, (req, res) => {
  const { datos, error } = validarAnimal(req.body);
  if (error) return res.status(400).json({ error });

  datos.estado = datos.estado || "Disponible";
  datos.imagen_url = datos.imagen_url || (datos.tipo === "Gato" ? "/img/gato.png" : "/img/perro.png");

  db.query("INSERT INTO animales SET ?", [datos], (err, result) => {
    if (err) {
      console.error("❌ Error SQL al registrar animal:", err.code, err.message);
      return res.status(500).json({ error: "Error al registrar animal" });
    }
    res.json({ ok: true, id: result.insertId, mensaje: "Animal registrado correctamente" });
  });
});

/* ======================
   EDITAR (SOLO ADMIN)
====================== */
router.put("/:id", soloAdmin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id)) return res.status(400).json({ error: "ID inválido" });

  const { datos, error } = validarAnimal(req.body, { parcial: true });
  if (error) return res.status(400).json({ error });
  if (Object.keys(datos).length === 0) {
    return res.status(400).json({ error: "No hay cambios válidos" });
  }

  db.query("UPDATE animales SET ? WHERE id = ?", [datos, id], (err, result) => {
    if (err) {
      console.error("❌ Error al actualizar animal:", err.code);
      return res.status(500).json({ error: "Error al actualizar animal" });
    }
    if (result.affectedRows === 0) return res.status(404).json({ error: "Animal no encontrado" });
    res.json({ ok: true, mensaje: "Animal actualizado correctamente" });
  });
});

/* ======================
   ELIMINAR (SOLO ADMIN)
====================== */
router.delete("/:id", soloAdmin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id)) return res.status(400).json({ error: "ID inválido" });

  db.query("DELETE FROM animales WHERE id = ?", [id], (err, result) => {
    if (err) {
      console.error("❌ Error al eliminar animal:", err.code);
      return res.status(500).json({ error: "Error al eliminar animal" });
    }
    if (result.affectedRows === 0) return res.status(404).json({ error: "Animal no encontrado" });
    res.json({ ok: true, mensaje: "Animal eliminado correctamente" });
  });
});

module.exports = router;
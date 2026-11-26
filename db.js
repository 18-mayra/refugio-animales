const mysql = require("mysql2");

const isLocal = process.env.DB_HOST === 'localhost' || process.env.DB_HOST === '127.0.0.1';

const config= {
    host: process.env.DB_HOST,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME,
    port: parseInt(process.env.DB_PORT) || 3307,
    ssl: {
        rejectUnauthorized: false
    },
    waitForConnections: true,
    connectionLimit: 10
};

if (!isLocal) {
    config.ssl = { rejectUnauthorized: false };
}

const pool = mysql.createPool(config);

// Test de conexión
pool.getConnection((err, connection) => {
    if (err) {
        console.error('\n❌ ERROR DE CONEXIÓN A MYSQL:');
        console.error('   Código:', err.code);
        console.error('   Mensaje:', err.message);
        console.error('\n💡 Configuración usada:');
        console.error('   Host:', process.env.DB_HOST);
        console.error('   Port:', process.env.DB_PORT);
        console.error('   User:', process.env.DB_USER);
        console.error('   Database:', process.env.DB_NAME);
        console.error('   Password:', process.env.DB_PASSWORD ? '(definida)' : '(vacía)');
        return;
    }
    console.log(`✅ Conectado a MySQL ${isLocal ? 'LOCAL' : 'REMOTO'} - Base: ${process.env.DB_NAME}`);
    connection.release();
});


module.exports = pool;

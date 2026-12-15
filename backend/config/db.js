import "dotenv/config";
import mysql from "mysql2/promise";

const requiredInProduction = ["DB_HOST", "DB_USER", "DB_NAME"];
if (process.env.NODE_ENV === "production") {
    for (const key of requiredInProduction) {
        if (!process.env[key]) {
            throw new Error(`Missing required environment variable: ${key}`);
        }
    }
}

export const db = mysql.createPool({
    host: process.env.DB_HOST || "localhost",
    user: process.env.DB_USER || "root",
    password: process.env.DB_PASSWORD || "MySQL@123456",
    database: process.env.DB_NAME || "quanlynhansu",
    port: Number(process.env.DB_PORT || 3306)
    
});

try {
    const connection = await db.getConnection();
    console.log("Ket noi MySQL thanh cong.");
    connection.release();
} catch (error) {
    console.log("Ket noi MySQL that bai:", error.message);
}

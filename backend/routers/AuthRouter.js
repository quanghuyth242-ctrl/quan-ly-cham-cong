import express from "express";
import { login, logout } from "../controllers/authController.js";

const router = express.Router();

// Luôn hiển thị form đăng nhập, kể cả khi phiên còn tồn tại.
router.get("/login", (req, res) => {
    res.render("auth", {
        error: null,
        message: req.query.loggedOut ? "Bạn đã đăng xuất khỏi hệ thống." : null
    });
});

router.post("/login", login);

// Logout chỉ cho POST (cùng origin) để tránh CSRF qua GET.
router.get("/logout", (req, res) => res.status(405).send("Method Not Allowed"));
router.post("/logout", logout);

export default router;

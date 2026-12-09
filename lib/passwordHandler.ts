import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";

function getJwtSecret() {
    const secret = process.env.JWT_SECRET;
    if (!secret) throw new Error("JWT_SECRET is not configured.");
    return secret;
}

export function hashPassword(password: string){
    return bcrypt.hashSync(password, 10);
}

export function comparePassword(password: string, hash: string){
    return bcrypt.compareSync(password, hash);
}

export function generateToken(user: { email: string }) {
    return jwt.sign({ user }, getJwtSecret(), { expiresIn: "24h" });
}

export function verifyToken(token: string) {
    return jwt.verify(token, getJwtSecret());
}

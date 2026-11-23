import type { Request, Response } from "express";
import { createToken } from "../services/auth.services";
import {
  exchangeFacebookCode,
  exchangeLineCode,
  findOrCreateSocialUser,
  SocialConfigError,
  verifyFacebookAccessToken,
  verifyGoogleAccessToken,
  verifyLineIdToken,
} from "../services/social.services";
import type { SocialProfile } from "../services/social.services";

/** POST /auth/social — รับ Google/Facebook token หรือ LINE code แล้วออก JWT ของระบบ */
export async function socialLogin(req: Request, res: Response) {
  try {
    const { provider, accessToken, code, redirectUri } = (req.body ?? {}) as {
      provider?: string;
      accessToken?: string;
      code?: string;
      redirectUri?: string;
    };

    if (
      provider !== "GOOGLE" &&
      provider !== "FACEBOOK" &&
      provider !== "LINE"
    ) {
      return res.status(400).json({
        message: "ยังไม่รองรับผู้ให้บริการนี้",
      });
    }

    let tokenToVerify = accessToken;

    if (provider === "FACEBOOK" && typeof code === "string" && code !== "") {
      if (typeof redirectUri !== "string" || redirectUri === "") {
        return res.status(400).json({ message: "ไม่พบ redirect URI จาก Facebook" });
      }
      tokenToVerify = await exchangeFacebookCode(code, redirectUri);
    }

    if (provider === "LINE") {
      if (typeof code !== "string" || code === "") {
        return res
          .status(400)
          .json({ message: "ไม่พบรหัสยืนยันจาก LINE (code)" });
      }
      if (typeof redirectUri !== "string" || redirectUri === "") {
        return res.status(400).json({ message: "ไม่พบ redirect URI จาก LINE" });
      }

      const idToken = await exchangeLineCode(code, redirectUri);
      const profile = await verifyLineIdToken(idToken);

      return await finishSocialLogin(profile, res);
    }

    if (typeof tokenToVerify !== "string" || tokenToVerify === "") {
      return res.status(400).json({
        message: `ไม่พบ token จาก ${provider}`,
      });
    }

    const profile =
      provider === "GOOGLE"
        ? await verifyGoogleAccessToken(tokenToVerify)
        : await verifyFacebookAccessToken(tokenToVerify);

    return await finishSocialLogin(profile, res);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "ยืนยันตัวตนไม่สำเร็จ";
    console.error("[social] เข้าสู่ระบบไม่สำเร็จ:", message);

    // ตั้งค่าเซิร์ฟเวอร์ผิด ไม่ใช่ความผิดของผู้ใช้ — บอกให้ชัดว่าเป็นปัญหาฝั่งระบบ
    if (error instanceof SocialConfigError) {
      return res.status(500).json({
        message: `ระบบยังตั้งค่า LINE ไม่ครบ: ${error.message}`,
      });
    }

    return res.status(401).json({
      message: "ยืนยันตัวตนกับผู้ให้บริการไม่สำเร็จ กรุณาลองใหม่อีกครั้ง",
    });
  }
}

/** สร้าง/หาผู้ใช้ แล้วออก JWT ของระบบ */
async function finishSocialLogin(profile: SocialProfile, res: Response) {
  const user = await findOrCreateSocialUser(profile);

  const token = await createToken({
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    role: user.role,
  });

  return res.status(200).json({
    token,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      role: user.role,
      avatarUrl: user.avatarUrl,
    },
  });
}

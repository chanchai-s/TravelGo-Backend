import axios from "axios";
import prisma from "../lib/prismaClient";
import { findUserByEmail } from "./auth.services";
import { createUserByGoogle } from "./google.services";

/** ตั้งค่าผู้ให้บริการยังไม่ครบ — ไม่ใช่ความผิดของผู้ใช้ จึงไม่ควรตอบ 401 */
export class SocialConfigError extends Error {}

/** ข้อมูลผู้ใช้ที่ผ่านการยืนยันกับผู้ให้บริการภายนอกแล้ว */
export type SocialProfile = {
  provider: "GOOGLE" | "FACEBOOK" | "LINE";
  providerUserId: string;
  email: string;
  name: string | null;
  picture: string | null;
};

type GoogleTokenInfo = {
  aud?: string;
  sub?: string;
  email?: string;
  email_verified?: string | boolean;
  name?: string;
  picture?: string;
};

type GoogleUserInfo = {
  sub?: string;
  name?: string;
  picture?: string;
  email?: string;
};

type FacebookDebugResult = {
  data: {
    app_id?: string;
    is_valid?: boolean;
    user_id?: string;
  };
};

type FacebookUserInfo = {
  id?: string;
  name?: string;
  email?: string;
  picture?: {
    data?: {
      url?: string;
    };
  };
};

/** ตรวจ Google access token */
export async function verifyGoogleAccessToken(
  accessToken: string,
): Promise<SocialProfile> {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!clientId) {
    throw new Error("ยังไม่ได้ตั้งค่า GOOGLE_CLIENT_ID");
  }

  const { data } = await axios.get<GoogleTokenInfo>(
    "https://oauth2.googleapis.com/tokeninfo",
    { params: { access_token: accessToken }, timeout: 10_000 },
  );

  if (data.aud !== clientId) {
    throw new Error("Google token นี้ไม่ใช่ของแอปนี้");
  }
  if (!data.sub || !data.email) {
    throw new Error("Google token ไม่มีข้อมูลผู้ใช้");
  }

  const verified = data.email_verified === true || data.email_verified === "true";
  if (!verified) {
    throw new Error("อีเมล Google ยังไม่ได้ยืนยัน");
  }

  const { data: info } = await axios.get<GoogleUserInfo>(
    "https://www.googleapis.com/oauth2/v3/userinfo",
    {
      headers: { Authorization: `Bearer ${accessToken}` },
      timeout: 10_000,
    },
  );

  if (info.sub !== undefined && info.sub !== data.sub) {
    throw new Error("ข้อมูลผู้ใช้ Google ไม่ตรงกัน");
  }

  return {
    provider: "GOOGLE",
    providerUserId: data.sub,
    email: data.email,
    name: info.name?.trim() || data.name?.trim() || null,
    picture: info.picture?.trim() || null,
  };
}

/** Facebook OAuth redirect: แลก authorization code เป็น access token แล้วตรวจยืนยัน */
export async function exchangeFacebookCode(
  code: string,
  redirectUri: string,
): Promise<string> {
  const appId = process.env.FACEBOOK_APP_ID;
  const appSecret = process.env.FACEBOOK_APP_SECRET;

  if (!appId) throw new Error("ยังไม่ได้ตั้งค่า FACEBOOK_APP_ID");
  if (!appSecret) throw new Error("ยังไม่ได้ตั้งค่า FACEBOOK_APP_SECRET");
  if (appSecret === appId) {
    throw new Error("FACEBOOK_APP_SECRET ไม่ถูกต้อง — ต้องตั้งค่า App Secret จริง ไม่ใช่ App ID");
  }

  const { data } = await axios.get<{ access_token?: string }>(
    "https://graph.facebook.com/v19.0/oauth/access_token",
    {
      params: {
        client_id: appId,
        client_secret: appSecret,
        redirect_uri: redirectUri,
        code,
      },
      timeout: 10_000,
    },
  );

  if (!data.access_token) {
    throw new Error("แลก Facebook authorization code ไม่สำเร็จ");
  }

  return data.access_token;
}

/** ตรวจ Facebook access token */
export async function verifyFacebookAccessToken(
  accessToken: string,
): Promise<SocialProfile> {
  const appId = process.env.FACEBOOK_APP_ID;
  const appSecret = process.env.FACEBOOK_APP_SECRET;

  if (!appId) {
    throw new Error("ยังไม่ได้ตั้งค่า FACEBOOK_APP_ID");
  }
  if (!appSecret) {
    throw new Error("ยังไม่ได้ตั้งค่า FACEBOOK_APP_SECRET");
  }
  if (appSecret === appId) {
    throw new Error("FACEBOOK_APP_SECRET ไม่ถูกต้อง — ต้องตั้งค่า App Secret จริง ไม่ใช่ App ID");
  }

  const appAccessToken = `${appId}|${appSecret}`;
  const { data: debug } = await axios.get<FacebookDebugResult>(
    "https://graph.facebook.com/debug_token",
    {
      params: {
        input_token: accessToken,
        access_token: appAccessToken,
      },
      timeout: 10_000,
    },
  );

  if (!debug.data.is_valid) {
    throw new Error("Facebook token ไม่ถูกต้อง");
  }
  if (debug.data.app_id !== appId) {
    throw new Error("Facebook token ไม่ใช่ของแอปนี้");
  }
  if (!debug.data.user_id) {
    throw new Error("Facebook token ไม่มีข้อมูลผู้ใช้");
  }

  const { data: user } = await axios.get<FacebookUserInfo>(
    `https://graph.facebook.com/${debug.data.user_id}`,
    {
      params: {
        fields: "id,name,email,picture.type(large)",
        access_token: accessToken,
      },
      timeout: 10_000,
    },
  );

  if (!user.id) {
    throw new Error("ดึงข้อมูลผู้ใช้ Facebook ไม่สำเร็จ");
  }

  const email = user.email?.trim() || `facebook-${user.id}@social.local`;

  return {
    provider: "FACEBOOK",
    providerUserId: user.id,
    email,
    name: user.name?.trim() || null,
    picture: user.picture?.data?.url?.trim() || null,
  };
}

type LineTokenResponse = {
  access_token?: string;
  id_token?: string;
};

type LineIdTokenPayload = {
  iss?: string;
  sub?: string;
  aud?: string;
  name?: string;
  picture?: string;
  email?: string;
};

/** อ่านรายละเอียด error จาก LINE เพื่อใช้บันทึก log */
function lineErrorText(error: unknown, fallback: string): string {
  if (axios.isAxiosError(error)) {
    const data = error.response?.data as
      | { error?: string; error_description?: string }
      | undefined;
    const detail = data?.error_description ?? data?.error;
    if (typeof detail === "string" && detail !== "") {
      return `${fallback}: ${detail}`;
    }
  }
  if (error instanceof Error && error.message !== "") {
    return `${fallback}: ${error.message}`;
  }
  return fallback;
}

function lineConfig(): { channelId: string; channelSecret: string } {
  const channelId = process.env.LINE_CHANNEL_ID;
  const channelSecret = process.env.LINE_CHANNEL_SECRET;

  if (!channelId) throw new SocialConfigError("ยังไม่ได้ตั้งค่า LINE_CHANNEL_ID");
  if (!channelSecret) {
    throw new SocialConfigError("ยังไม่ได้ตั้งค่า LINE_CHANNEL_SECRET");
  }
  if (channelSecret === channelId) {
    throw new SocialConfigError(
      "LINE_CHANNEL_SECRET ไม่ถูกต้อง — ต้องตั้งค่า Channel Secret จริง ไม่ใช่ Channel ID",
    );
  }

  return { channelId, channelSecret };
}

/**
 * LINE Login: แลก authorization code เป็น id_token
 * LINE บังคับ form-urlencoded และ redirect_uri ต้องตรงกับตอนขอ authorize เป๊ะ ๆ
 */
export async function exchangeLineCode(
  code: string,
  redirectUri: string,
): Promise<string> {
  const { channelId, channelSecret } = lineConfig();

  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUri,
    client_id: channelId,
    client_secret: channelSecret,
  });

  try {
    const { data } = await axios.post<LineTokenResponse>(
      "https://api.line.me/oauth2/v2.1/token",
      body.toString(),
      {
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        timeout: 10_000,
      },
    );

    if (!data.id_token) {
      throw new Error("LINE ไม่ได้ส่ง id_token กลับมา");
    }

    return data.id_token;
  } catch (error) {
    throw new Error(
      lineErrorText(error, "แลก LINE authorization code ไม่สำเร็จ"),
    );
  }
}

/** ตรวจ LINE id_token กับ LINE โดยตรง — ไม่เชื่อข้อมูลที่ client ส่งมา */
export async function verifyLineIdToken(
  idToken: string,
): Promise<SocialProfile> {
  const { channelId } = lineConfig();

  let payload: LineIdTokenPayload;

  try {
    const body = new URLSearchParams({
      id_token: idToken,
      client_id: channelId,
    });
    const { data } = await axios.post<LineIdTokenPayload>(
      "https://api.line.me/oauth2/v2.1/verify",
      body.toString(),
      {
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        timeout: 10_000,
      },
    );
    payload = data;
  } catch (error) {
    throw new Error(lineErrorText(error, "LINE id_token ไม่ถูกต้อง"));
  }

  if (!payload.sub) {
    throw new Error("LINE id_token ไม่มีข้อมูลผู้ใช้");
  }
  if (payload.aud !== undefined && payload.aud !== channelId) {
    throw new Error("LINE token นี้ไม่ใช่ของแอปนี้");
  }
  if (payload.iss !== undefined && payload.iss !== "https://access.line.me") {
    throw new Error("LINE token มาจากผู้ให้บริการที่ไม่รู้จัก");
  }

  // LINE จะส่ง email มาก็ต่อเมื่อได้รับสิทธิ์ email — ถ้าไม่มีให้ใช้ที่อยู่สำรอง
  const email = payload.email?.trim() || `line-${payload.sub}@social.local`;

  return {
    provider: "LINE",
    providerUserId: payload.sub,
    email,
    name: payload.name?.trim() || null,
    picture: payload.picture?.trim() || null,
  };
}

/** ชื่อที่ระบบสร้างเอง (ยังไม่เคยตั้งชื่อจริง) */
function isAutoName(name: string, email: string): boolean {
  const trimmed = name.trim();
  return trimmed === "" || trimmed === email.split("@")[0];
}

/** รูปจากผู้ให้บริการภายนอก */
function isProviderAvatar(url: string): boolean {
  return (
    url.includes("googleusercontent.com") ||
    url.includes("fbcdn.net") ||
    url.includes("facebook.com") ||
    url.includes("line-scdn.net")
  );
}

/** หาบัญชีเดิมหรือสร้างบัญชีใหม่ */
export async function findOrCreateSocialUser(profile: SocialProfile) {
  const existing = await findUserByEmail(profile.email);
  if (!existing) {
    return createUserByGoogle({
      email: profile.email,
      name: profile.name,
      picture: profile.picture,
    });
  }

  const data: { name?: string; avatarUrl?: string } = {};

  if (
    profile.name !== null &&
    profile.name !== "" &&
    isAutoName(existing.name, existing.email)
  ) {
    data.name = profile.name;
  }

  if (
    profile.picture !== null &&
    profile.picture !== existing.avatarUrl &&
    (existing.avatarUrl === null || isProviderAvatar(existing.avatarUrl))
  ) {
    data.avatarUrl = profile.picture;
  }

  if (Object.keys(data).length === 0) {
    return existing;
  }

  return prisma.user.update({ where: { id: existing.id }, data });
}

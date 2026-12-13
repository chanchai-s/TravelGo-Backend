import { v2 as cloudinary } from "cloudinary";

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
} as any);

/**
 * ค่าใน .env ตัวอย่างเป็น placeholder (your_cloud ฯลฯ)
 * → ถือว่ายังไม่ได้ตั้งค่า อย่าเพิ่งยิงไป Cloudinary
 */
export function isCloudinaryConfigured(): boolean {
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME ?? "";
  const apiKey = process.env.CLOUDINARY_API_KEY ?? "";
  const apiSecret = process.env.CLOUDINARY_API_SECRET ?? "";
  const looksPlaceholder = (value: string) => value === "" || value.toLowerCase().startsWith("your_");
  return !looksPlaceholder(cloudName) && !looksPlaceholder(apiKey) && !looksPlaceholder(apiSecret);
}

export default cloudinary;

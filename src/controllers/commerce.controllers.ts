import type { Request, Response } from "express";
import prisma from "../lib/prismaClient";
import {
  addToCart,
  clearCart,
  getCart,
  listProducts,
  setCartQuantity,
} from "../services/commerce.services";

export async function listProductsController(req: Request, res: Response) {
  try {
    const category = typeof req.query.category === "string" ? req.query.category : undefined;
    const query = typeof req.query.query === "string" ? req.query.query : undefined;
    return res.status(200).json({ success: true, data: await listProducts(category, query) });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

export async function getCartController(req: Request, res: Response) {
  try {
    return res.status(200).json({ success: true, data: await getCart(req.user?.id ?? "") });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

export async function addToCartController(req: Request, res: Response) {
  try {
    const item = await addToCart(
      req.user?.id ?? "",
      String(req.body?.productId ?? ""),
      Number(req.body?.quantity ?? 1),
    );
    return res.status(200).json({ success: true, data: item });
  } catch (error: any) {
    return res.status(400).json({ success: false, message: error.message });
  }
}

export async function setCartQuantityController(req: Request, res: Response) {
  try {
    const item = await setCartQuantity(
      req.user?.id ?? "",
      String(req.params.id ?? ""),
      Number(req.body?.quantity ?? 0),
    );
    return res.status(200).json({ success: true, data: item });
  } catch (error: any) {
    return res.status(400).json({ success: false, message: error.message });
  }
}

export async function clearCartController(req: Request, res: Response) {
  try {
    await clearCart(req.user?.id ?? "");
    return res.status(200).json({ success: true });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

export async function listPlansController(req: Request, res: Response) {
  try {
    const plans = await prisma.tripPlan.findMany({
      where: { userId: req.user?.id ?? "" },
      include: { items: { orderBy: [{ day: "asc" }, { order: "asc" }] } },
      orderBy: { createdAt: "desc" },
    });
    return res.status(200).json({ success: true, data: plans });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

export async function createPlanController(req: Request, res: Response) {
  try {
    const userId = req.user?.id ?? "";
    const body = req.body ?? {};
    const startDate = new Date(String(body.startDate ?? ""));
    const endDate = new Date(String(body.endDate ?? ""));
    if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime()) || endDate < startDate) {
      throw new Error("ช่วงวันที่ทริปไม่ถูกต้อง");
    }

    const title = String(body.title ?? "").trim();
    if (title === "") {
      throw new Error("กรุณาตั้งชื่อแผนทริป");
    }
    if (title.length > 120) {
      throw new Error("ชื่อแผนยาวเกินไป");
    }
    const description = typeof body.description === "string" ? body.description.trim() : "";
    if (description.length > 1000) {
      throw new Error("คำอธิบายยาวเกินไป");
    }

    const rawItems = Array.isArray(body.items) ? body.items : [];
    if (rawItems.length > 100) {
      throw new Error("จำนวนรายการในแผนมากเกินไป");
    }

    const allowedTypes = new Set(["ACTIVITY", "STAY", "TRANSPORT", "NOTE"]);
    const items = rawItems.map((item: any, index: number) => {
      const type = String(item?.type ?? "ACTIVITY").toUpperCase();
      const targetId = String(item?.targetId ?? "").trim();
      if (!allowedTypes.has(type)) {
        throw new Error("ประเภทรายการในแผนไม่ถูกต้อง");
      }
      if (targetId === "") {
        throw new Error("รายการในแผนไม่ครบถ้วน");
      }
      const note = typeof item?.note === "string" && item.note.trim() !== "" ? item.note.trim() : null;
      if (note !== null && note.length > 500) {
        throw new Error("โน้ตในรายการยาวเกินไป");
      }
      return {
        day: Math.max(1, Math.min(60, Number(item?.day ?? 1))),
        order: Math.max(0, Number(item?.order ?? index)),
        type,
        targetId,
        note,
      };
    });

    const plan = await prisma.tripPlan.create({
      data: {
        userId,
        title,
        description: description !== "" ? description : null,
        startDate,
        endDate,
        items: { create: items },
      },
      include: { items: true },
    });
    return res.status(201).json({ success: true, data: plan });
  } catch (error: any) {
    return res.status(400).json({ success: false, message: error.message });
  }
}

export async function deletePlanController(req: Request, res: Response) {
  try {
    const plan = await prisma.tripPlan.findUnique({ where: { id: String(req.params.id) } });
    if (!plan || plan.userId !== req.user?.id) {
      return res.status(404).json({ success: false, message: "ไม่พบแผนทริป" });
    }
    await prisma.tripPlan.delete({ where: { id: plan.id } });
    return res.status(200).json({ success: true });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

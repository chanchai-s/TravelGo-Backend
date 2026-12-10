import prisma from "../lib/prismaClient";

export async function listProducts(category?: string, query?: string) {
  return prisma.product.findMany({
    where: {
      ...(category && category !== "all" ? { category } : {}),
      ...(query
        ? {
            OR: [
              { title: { contains: query } },
              { description: { contains: query } },
            ],
          }
        : {}),
    },
    orderBy: { title: "asc" },
  });
}

export async function getCart(userId: string) {
  const items = await prisma.cartItem.findMany({
    where: { userId },
    include: { product: true },
    orderBy: { createdAt: "asc" },
  });

  const total = items.reduce(
    (sum, item) => sum + item.product.price * item.quantity,
    0,
  );

  return { items, total };
}

export async function addToCart(userId: string, productId: string, quantity = 1) {
  if (!Number.isInteger(quantity) || quantity < 1) {
    throw new Error("จำนวนสินค้าไม่ถูกต้อง");
  }

  const product = await prisma.product.findUnique({ where: { id: productId } });
  if (!product) throw new Error("ไม่พบสินค้า");

  const existing = await prisma.cartItem.findFirst({
    where: { userId, productId },
  });

  if (existing) {
    return prisma.cartItem.update({
      where: { id: existing.id },
      data: { quantity: existing.quantity + quantity },
    });
  }

  return prisma.cartItem.create({ data: { userId, productId, quantity } });
}

export async function setCartQuantity(userId: string, cartItemId: string, quantity: number) {
  const item = await prisma.cartItem.findUnique({ where: { id: cartItemId } });
  if (!item || item.userId !== userId) throw new Error("ไม่พบสินค้าในตะกร้า");

  if (quantity <= 0) {
    await prisma.cartItem.delete({ where: { id: cartItemId } });
    return { deleted: true };
  }
  return prisma.cartItem.update({
    where: { id: cartItemId },
    data: { quantity: Math.min(99, quantity) },
  });
}

export async function clearCart(userId: string) {
  await prisma.cartItem.deleteMany({ where: { userId } });
}

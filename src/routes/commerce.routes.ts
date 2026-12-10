import { Router } from "express";
import authCheck from "../middleware/error.middleware";
import {
  addToCartController,
  clearCartController,
  createPlanController,
  deletePlanController,
  getCartController,
  listPlansController,
  listProductsController,
  setCartQuantityController,
} from "../controllers/commerce.controllers";

const commerceRoutes = Router();

commerceRoutes.get("/products", listProductsController);
commerceRoutes.get("/cart", authCheck, getCartController);
commerceRoutes.post("/cart/items", authCheck, addToCartController);
commerceRoutes.patch("/cart/items/:id", authCheck, setCartQuantityController);
commerceRoutes.delete("/cart", authCheck, clearCartController);

commerceRoutes.get("/plans", authCheck, listPlansController);
commerceRoutes.post("/plans", authCheck, createPlanController);
commerceRoutes.delete("/plans/:id", authCheck, deletePlanController);

export default commerceRoutes;

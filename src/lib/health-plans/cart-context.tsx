"use client";

/**
 * IDEAL HEALTH PLANS - Shopping Cart Context
 * 
 * Manages:
 * - Cart items (add/remove plans)
 * - Cadence selection (monthly/annual) - locked early
 * - Payment method (card/ACH) - affects pricing
 * - Compare list (up to 4 plans)
 * - Persistence to localStorage
 * 
 * Flow:
 * 1. First visit → show cadence selection modal
 * 2. User selects monthly or annual
 * 3. All prices lock to that cadence
 * 4. User can add plans, adjust payment method
 * 5. Cart persists across sessions
 */

import React, { createContext, useContext, useEffect, useState, useCallback } from "react";
import type { CartState, CartItem, CatalogProduct, Cadence, PaymentMethod } from "@/lib/health-plans/types";

import { isBflSlug, isEssentialsSlug, isMembershipProgramSlug, isRxSlug } from "@/convex/lib/productSlugs";
import { normalizeProgramCart } from "./cart-rules";

const STORAGE_KEY = "ideal-health-cart";
const CADENCE_SELECTED_KEY = "ideal-cadence-selected";
const SESSION_ID_KEY = "ideal-cart-session-id";
const CART_NAMESPACE_KEY = "ideal-cart-namespace";
const MAX_COMPARE_ITEMS = 4;

type CartNamespace = "health" | "newideal" | "other";

function getCartNamespace(pathname: string | null): CartNamespace {
  if (!pathname) return "other";
  if (pathname.startsWith("/health")) return "health";
  if (pathname.startsWith("/newideal")) return "newideal";
  return "other";
}

interface CartContextType {
  // State
  cart: CartState;
  isLoaded: boolean;
  showCadenceModal: boolean;
  monthlyOnly: boolean;
  
  // Cart actions
  addItem: (product: CatalogProduct) => void;
  removeItem: (productId: string) => void;
  clearCart: () => void;
  isInCart: (productId: string) => boolean;
  
  // Cadence actions
  setCadence: (cadence: Cadence) => void;
  confirmCadence: () => void;
  requestCadenceChange: () => void;
  
  // Payment method
  setPaymentMethod: (method: PaymentMethod) => void;
  
  // Referral
  setReferralCode: (code: string, source?: "url" | "manual") => void;
  
  // Compare actions
  addToCompare: (productId: string) => void;
  removeFromCompare: (productId: string) => void;
  clearCompare: () => void;
  isInCompare: (productId: string) => boolean;
  
  // Computed values
  itemCount: number;
  subtotalCents: number;
  achSavingsCents: number;
  
  // Sync
  syncProductPricing: (freshProducts: CatalogProduct[]) => void;
}

const defaultCart: CartState = {
  items: [],
  cadence: "monthly",
  paymentMethod: "card",
  compareItems: [],
};

const CartContext = createContext<CartContextType | null>(null);

export function CartProvider({ children, storageNamespace }: { children: React.ReactNode; storageNamespace?: string }) {
  // White-label brands keep separate carts on the same host. The original keys
  // remain in use for /health and /newideal to preserve their existing storage.
  const cartStorageKey = storageNamespace ? `${STORAGE_KEY}:${storageNamespace}` : STORAGE_KEY;
  const cadenceStorageKey = storageNamespace ? `${CADENCE_SELECTED_KEY}:${storageNamespace}` : CADENCE_SELECTED_KEY;
  const sessionStorageKey = storageNamespace ? `${SESSION_ID_KEY}:${storageNamespace}` : SESSION_ID_KEY;
  const [cart, setCart] = useState<CartState>(defaultCart);
  const [isLoaded, setIsLoaded] = useState(false);
  const [showCadenceModal, setShowCadenceModal] = useState(false);
  const [hasSelectedCadence, setHasSelectedCadence] = useState(false);
  const [sessionId, setSessionId] = useState<string | null>(null);
  
  // TODO: Wire Convex mutations when checkout API is ready
  // const createSession = useMutation(api.subscriptions.cartMutations.createSession);
  // const addToSession = useMutation(api.subscriptions.cartMutations.addItem);
  // const removeFromSession = useMutation(api.subscriptions.cartMutations.removeItem);
  // const updateSessionPricing = useMutation(api.subscriptions.cartMutations.updatePricing);
  
  // Load from localStorage on mount
  useEffect(() => {
    try {
      const pathname = window.location.pathname;
      const currentNamespace = getCartNamespace(pathname);
      const previousNamespace = storageNamespace ? null : localStorage.getItem(CART_NAMESPACE_KEY);
      const switchedBetweenHealthSites =
        previousNamespace &&
        previousNamespace !== currentNamespace &&
        ["health", "newideal"].includes(previousNamespace) &&
        ["health", "newideal"].includes(currentNamespace);

      if (switchedBetweenHealthSites) {
        localStorage.removeItem(cartStorageKey);
        localStorage.removeItem(cadenceStorageKey);
        localStorage.removeItem(sessionStorageKey);
      }

      if (!storageNamespace) localStorage.setItem(CART_NAMESPACE_KEY, currentNamespace);

      const stored = localStorage.getItem(cartStorageKey);
      const cadenceSelected = localStorage.getItem(cadenceStorageKey) === "true";
      const savedSessionId = localStorage.getItem(sessionStorageKey);
      
      if (stored) {
        const parsed = JSON.parse(stored);
        // Cookie fallback: if localStorage has no referralCode, check the
        // ideal_ref cookie (set server-side from /[agentSlug] redirect)
        if (!parsed?.referralCode) {
          const m = document.cookie.match(/(?:^|; )ideal_ref=([^;]+)/);
          if (m) {
            parsed.referralCode = decodeURIComponent(m[1]);
            parsed.referralCodeSource = "url";
          }
        }
        setCart(normalizeProgramCart(parsed));
      } else {
        // No localStorage at all — still check cookie
        const m = document.cookie.match(/(?:^|; )ideal_ref=([^;]+)/);
        if (m) {
          setCart((prev) => ({
            ...prev,
            referralCode: decodeURIComponent(m[1]),
            referralCodeSource: "url",
          }));
        }
      }
      
      if (cadenceSelected) {
        setHasSelectedCadence(true);
      }
      
      if (savedSessionId) {
        setSessionId(savedSessionId);
      }
    } catch {
      // Invalid storage, reset
      localStorage.removeItem(cartStorageKey);
      localStorage.removeItem(cadenceStorageKey);
      localStorage.removeItem(sessionStorageKey);
      if (!storageNamespace) localStorage.removeItem(CART_NAMESPACE_KEY);
    }
    setIsLoaded(true);
  }, [cartStorageKey, cadenceStorageKey, sessionStorageKey, storageNamespace]);
  
  // Persist to localStorage on changes
  useEffect(() => {
    if (isLoaded) {
      localStorage.setItem(cartStorageKey, JSON.stringify(cart));
      
      // TODO: Sync to Convex cartSessions when checkout API is ready
      // if (sessionId) {
      //   try {
      //     updateSessionPricing({
      //       sessionId,
      //       subtotal: subtotalCents,
      //       discount: achSavingsCents,
      //       items: cart.items.map(i => ({ productId: i.productId, quantity: 1 })),
      //     });
      //   } catch (err) {
      //     console.warn('Failed to sync cart to Convex:', err);
      //     // Continue with localStorage fallback
      //   }
      // }
    }
  }, [cart, isLoaded, sessionId, cartStorageKey]);
  
  // Add item to cart
  const addItem = useCallback((product: CatalogProduct) => {
    // If cadence not selected yet, automatically set to monthly and mark as selected
    if (!hasSelectedCadence) {
      setHasSelectedCadence(true);
      localStorage.setItem(cadenceStorageKey, "true");
      setShowCadenceModal(false);
      // Continue to add the item below
    }
    
    setCart((prev) => {
      // Don't add duplicates
      if (prev.items.some((item) => item.productId === product._id)) {
        return prev;
      }
      const newCart = normalizeProgramCart({
        ...prev,
        items: [
          ...prev.items.filter((item) => {
            // Essentials includes BFL and RxValet; each standalone piece replaces Essentials.
            if (isEssentialsSlug(product.slug)) return !isMembershipProgramSlug(item.product.slug);
            if (isBflSlug(product.slug)) return !isEssentialsSlug(item.product.slug) && !isBflSlug(item.product.slug);
            if (isRxSlug(product.slug)) return !isEssentialsSlug(item.product.slug) && !isRxSlug(item.product.slug);
            if (product.category === "dental") return item.product.category !== "dental";
            return true;
          }),
          {
            productId: product._id,
            product,
            addedAt: Date.now(),
          },
        ],
      });
      
      // TODO: Call Convex addItem mutation when checkout API is ready
      // if (sessionId) {
      //   try {
      //     addToSession({
      //       sessionId,
      //       productId: product._id,
      //     });
      //   } catch (err) {
      //     console.warn('Failed to sync to Convex:', err);
      //   }
      // }
      
      return newCart;
    });
  }, [hasSelectedCadence, sessionId, cadenceStorageKey]);
  
  // Remove item from cart
  const removeItem = useCallback((productId: string) => {
    setCart((prev) => {
      const newCart = {
        ...prev,
        items: prev.items.filter((item) => item.productId !== productId),
      };
      
      // TODO: Call Convex removeItem mutation when checkout API is ready
      // if (sessionId) {
      //   try {
      //     removeFromSession({
      //       sessionId,
      //       productId,
      //     });
      //   } catch (err) {
      //     console.warn('Failed to sync to Convex:', err);
      //   }
      // }
      
      return newCart;
    });
  }, [sessionId]);
  
  // Clear cart
  const clearCart = useCallback(() => {
    setCart((prev) => ({ ...prev, items: [] }));
  }, []);
  
  // Check if in cart
  const isInCart = useCallback(
    (productId: string) => cart.items.some((item) => item.productId === productId),
    [cart.items]
  );
  
  // Set cadence
  const setCadence = useCallback((cadence: Cadence) => {
    setCart((prev) => normalizeProgramCart({ ...prev, cadence }));
  }, []);
  
  // Confirm cadence selection
  const confirmCadence = useCallback(() => {
    setHasSelectedCadence(true);
    localStorage.setItem(cadenceStorageKey, "true");
    setShowCadenceModal(false);
    
    // Check for pending add
    const pendingAdd = localStorage.getItem("ideal-pending-add");
    if (pendingAdd) {
      localStorage.removeItem("ideal-pending-add");
      // Note: caller should re-trigger addItem with the product
    }
  }, [cadenceStorageKey]);
  
  // Request cadence change (shows warning if cart not empty)
  const requestCadenceChange = useCallback(() => {
    if (!cart.items.some((item) => isMembershipProgramSlug(item.product.slug))) setShowCadenceModal(true);
  }, [cart.items]);
  
  // Set payment method
  const setPaymentMethod = useCallback((method: PaymentMethod) => {
    setCart((prev) => ({ ...prev, paymentMethod: method }));
  }, []);

  // Set referral code
  const setReferralCode = useCallback((code: string, source?: "url" | "manual") => {
    setCart((prev) => ({
      ...prev,
      referralCode: code || undefined,
      referralCodeSource: code ? (source ?? "manual") : undefined,
    }));
  }, []);
  
  // Refresh cart item pricing from fresh Convex product data (fixes stale localStorage)
  const syncProductPricing = useCallback((freshProducts: CatalogProduct[]) => {
    setCart((prev) => {
      const updated = prev.items.map((item) => {
        const fresh = freshProducts.find((p) => p._id === item.productId);
        if (fresh && fresh.pricing) {
          return { ...item, product: { ...item.product, pricing: fresh.pricing } };
        }
        return item;
      });
      if (updated.every((u, i) => u === prev.items[i])) return prev;
      return { ...prev, items: updated };
    });
  }, []);

  // Compare list management
  const addToCompare = useCallback((productId: string) => {
    setCart((prev) => {
      if (prev.compareItems.length >= MAX_COMPARE_ITEMS) {
        return prev;
      }
      if (prev.compareItems.includes(productId)) {
        return prev;
      }
      return {
        ...prev,
        compareItems: [...prev.compareItems, productId],
      };
    });
  }, []);
  
  const removeFromCompare = useCallback((productId: string) => {
    setCart((prev) => ({
      ...prev,
      compareItems: prev.compareItems.filter((id) => id !== productId),
    }));
  }, []);
  
  const clearCompare = useCallback(() => {
    setCart((prev) => ({ ...prev, compareItems: [] }));
  }, []);
  
  const isInCompare = useCallback(
    (productId: string) => cart.compareItems.includes(productId),
    [cart.compareItems]
  );
  
  // Computed values
  const itemCount = cart.items.length;
  
  // Subtotal is ALWAYS based on card pricing (the base price)
  const subtotalCents = cart.items.reduce((total, item) => {
    const { pricing } = item.product;
    const { cadence } = cart;
    
    if (cadence === "monthly") {
      return total + pricing.monthlyCardCents;
    }
    return total + pricing.annualCardCents;
  }, 0);
  
  const achSavingsCents = cart.items.reduce((total, item) => {
    const { pricing } = item.product;
    const { cadence } = cart;
    
    if (cadence === "monthly") {
      return total + (pricing.monthlyCardCents - pricing.monthlyACHCents);
    }
    return total + (pricing.annualCardCents - pricing.annualACHCents);
  }, 0);
  
  return (
    <CartContext.Provider
      value={{
        cart,
        isLoaded,
        showCadenceModal,
        monthlyOnly: cart.items.some((item) => isMembershipProgramSlug(item.product.slug)),
        addItem,
        removeItem,
        clearCart,
        isInCart,
        setCadence,
        confirmCadence,
        requestCadenceChange,
        setPaymentMethod,
        setReferralCode,
        syncProductPricing,
        addToCompare,
        removeFromCompare,
        clearCompare,
        isInCompare,
        itemCount,
        subtotalCents,
        achSavingsCents,
      }}
    >
      {children}
    </CartContext.Provider>
  );
}

export function useCart() {
  const context = useContext(CartContext);
  if (!context) {
    throw new Error("useCart must be used within a CartProvider");
  }
  return context;
}

export function useCartOptional() { return useContext(CartContext); }

const { Cart, User, Product, CartItem, CartDiscount, CartCoupon, CartGiftCard, CartNote, CartShare, CartAnalytics, Notification } = require('../models');
const { sequelize, Op } = require('../config/database');
const { v4: uuidv4 } = require('uuid');
const logger = require('../config/logger');

class CartController {
  // ========================================
  // CART MANAGEMENT
  // ========================================

  /**
   * Get User Cart
   * GET /api/v1/cart
   */
  async getCart(req, res) {
    try {
      const { userId, sessionId } = req.query;

      let cart;

      if (userId) {
        // Get user cart
        cart = await Cart.findOrCreateForUser(userId);
      } else if (sessionId) {
        // Get guest cart
        cart = await Cart.findOrCreateGuest(sessionId);
      } else {
        return res.status(400).json({
          success: false,
          error: 'User ID or session ID is required'
        });
      }

      // Get cart items with product details
      await cart.reload({
        include: [{
          model: CartItem,
          as: 'items',
          include: [{
            model: Product,
            as: 'product',
            include: [{
              model: ProductImage,
              as: 'images',
              where: { isPrimary: true },
              required: false
            }]
          }]
        }]
      });

      res.status(200).json({
        success: true,
        data: {
          cart: cart.toJSON()
        }
      });

    } catch (error) {
      logger.error('Get cart error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve cart. Please try again.'
      });
    }
  }

  /**
   * Add Item to Cart
   * POST /api/v1/cart/items
   */
  async addItem(req, res) {
    try {
      const { productId, quantity = 1, variantId, options } = req.body;
      const { userId, sessionId } = req.query;

      if (!productId) {
        return res.status(400).json({
          success: false,
          error: 'Product ID is required'
        });
      }

      let cart;

      if (userId) {
        cart = await Cart.findOrCreateForUser(userId);
      } else if (sessionId) {
        cart = await Cart.findOrCreateGuest(sessionId);
      } else {
        return res.status(400).json({
          success: false,
          error: 'User ID or session ID is required'
        });
      }

      // Add item to cart
      const cartItem = await cart.addItem(productId, quantity, variantId, options);

      // Track cart analytics
      await this.trackCartEvent(cart.id, 'item_added', {
        productId,
        quantity,
        variantId,
        userId,
        sessionId
      });

      res.status(201).json({
        success: true,
        message: 'Item added to cart',
        data: {
          cartItem,
          cart: cart.toJSON()
        }
      });

    } catch (error) {
      logger.error('Add item to cart error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to add item to cart. Please try again.'
      });
    }
  }

  /**
   * Update Cart Item
   * PUT /api/v1/cart/items/:itemId
   */
  async updateItem(req, res) {
    try {
      const { itemId } = req.params;
      const { quantity } = req.body;
      const { userId, sessionId } = req.query;

      if (!quantity || quantity < 0) {
        return res.status(400).json({
          success: false,
          error: 'Valid quantity is required'
        });
      }

      let cart;

      if (userId) {
        cart = await Cart.findOrCreateForUser(userId);
      } else if (sessionId) {
        cart = await Cart.findOrCreateGuest(sessionId);
      } else {
        return res.status(400).json({
          success: false,
          error: 'User ID or session ID is required'
        });
      }

      // Find cart item
      const cartItem = await CartItem.findOne({
        where: { id: itemId, cartId: cart.id }
      });

      if (!cartItem) {
        return res.status(404).json({
          success: false,
          error: 'Item not found in cart'
        });
      }

      // Update item quantity
      if (quantity === 0) {
        await cart.removeItem(cartItem.productId, cartItem.variantId);
        message = 'Item removed from cart';
      } else {
        await cart.updateItemQuantity(cartItem.productId, quantity, cartItem.variantId);
        message = 'Item quantity updated';
      }

      // Track cart analytics
      await this.trackCartEvent(cart.id, 'item_updated', {
        productId: cartItem.productId,
        oldQuantity: cartItem.quantity,
        newQuantity: quantity,
        userId,
        sessionId
      });

      res.status(200).json({
        success: true,
        message,
        data: {
          cart: cart.toJSON()
        }
      });

    } catch (error) {
      logger.error('Update cart item error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to update cart item. Please try again.'
      });
    }
  }

  /**
   * Remove Item from Cart
   * DELETE /api/v1/cart/items/:itemId
   */
  async removeItem(req, res) {
    try {
      const { itemId } = req.params;
      const { userId, sessionId } = req.query;

      let cart;

      if (userId) {
        cart = await Cart.findOrCreateForUser(userId);
      } else if (sessionId) {
        cart = await Cart.findOrCreateGuest(sessionId);
      } else {
        return res.status(400).json({
          success: false,
          error: 'User ID or session ID is required'
        });
      }

      // Find cart item
      const cartItem = await CartItem.findOne({
        where: { id: itemId, cartId: cart.id }
      });

      if (!cartItem) {
        return res.status(404).json({
          success: false,
          error: 'Item not found in cart'
        });
      }

      // Remove item
      await cart.removeItem(cartItem.productId, cartItem.variantId);

      // Track cart analytics
      await this.trackCartEvent(cart.id, 'item_removed', {
        productId: cartItem.productId,
        quantity: cartItem.quantity,
        userId,
        sessionId
      });

      res.status(200).json({
        success: true,
        message: 'Item removed from cart',
        data: {
          cart: cart.toJSON()
        }
      });

    } catch (error) {
      logger.error('Remove cart item error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to remove item from cart. Please try again.'
      });
    }
  }

  /**
   * Clear Cart
   * DELETE /api/v1/cart
   */
  async clearCart(req, res) {
    try {
      const { userId, sessionId } = req.query;

      let cart;

      if (userId) {
        cart = await Cart.findOrCreateForUser(userId);
      } else if (sessionId) {
        cart = await Cart.findOrCreateGuest(sessionId);
      } else {
        return res.status(400).json({
          success: false,
          error: 'User ID or session ID is required'
        });
      }

      // Clear cart
      await cart.clearCart();

      // Track cart analytics
      await this.trackCartEvent(cart.id, 'cart_cleared', {
        userId,
        sessionId
      });

      res.status(200).json({
        success: true,
        message: 'Cart cleared successfully'
      });

    } catch (error) {
      logger.error('Clear cart error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to clear cart. Please try again.'
      });
    }
  }

  /**
   * Apply Coupon to Cart
   * POST /api/v1/cart/coupon
   */
  async applyCoupon(req, res) {
    try {
      const { couponCode } = req.body;
      const { userId, sessionId } = req.query;

      if (!couponCode) {
        return res.status(400).json({
          success: false,
          error: 'Coupon code is required'
        });
      }

      let cart;

      if (userId) {
        cart = await Cart.findOrCreateForUser(userId);
      } else if (sessionId) {
        cart = await Cart.findOrCreateGuest(sessionId);
      } else {
        return res.status(400).json({
          success: false,
          error: 'User ID or session ID is required'
        });
      }

      // Apply coupon
      const coupon = await cart.applyCoupon(couponCode);

      // Track coupon applied
      await this.trackCartEvent(cart.id, 'coupon_applied', {
        couponCode,
        discountType: coupon.type,
        discountValue: coupon.value,
        userId,
        sessionId
      });

      res.status(200).json({
        success: true,
        message: 'Coupon applied successfully',
        data: {
          coupon,
          cart: cart.toJSON()
        }
      });

    } catch (error) {
      logger.error('Apply coupon error:', error);
      res.status(400).json({
        success: false,
        error: error.message || 'Failed to apply coupon. Please try again.'
      });
    }
  }

  /**
   * Remove Coupon from Cart
   * DELETE /api/v1/cart/coupon/:couponId
   */
  async removeCoupon(req, res) {
    try {
      const { couponId } = req.params;
      const { userId, sessionId } = req.query;

      let cart;

      if (userId) {
        cart = await Cart.findOrCreateForUser(userId);
      } else if (sessionId) {
        cart = await Cart.findOrCreateGuest(sessionId);
      } else {
        return res.status(400).json({
          success: false,
          error: 'User ID or session ID is required'
        });
      }

      // Remove coupon
      await cart.removeCoupon(couponId);

      // Track coupon removed
      await this.trackCartEvent(cart.id, 'coupon_removed', {
        couponId,
        userId,
        sessionId
      });

      res.status(200).json({
        success: true,
        message: 'Coupon removed successfully',
        data: {
          cart: cart.toJSON()
        }
      });

    } catch (error) {
      logger.error('Remove coupon error:', error);
      res.status(400).json({
        success: false,
        error: error.message || 'Failed to remove coupon. Please try again.'
      });
    }
  }

  /**
   * Apply Gift Card to Cart
   * POST /api/v1/cart/gift-card
   */
  async applyGiftCard(req, res) {
    try {
      const { giftCardCode } = req.body;
      const { userId, sessionId } = req.query;

      if (!giftCardCode) {
        return res.status(400).json({
          success: false,
          error: 'Gift card code is required'
        });
      }

      let cart;

      if (userId) {
        cart = await Cart.findOrCreateForUser(userId);
      } else if (sessionId) {
        cart = await Cart.findOrCreateGuest(sessionId);
      } else {
        return res.status(400).json({
          success: false,
          error: 'User ID or session ID is required'
        });
      }

      // Apply gift card
      const giftCard = await cart.applyGiftCard(giftCardCode);

      // Track gift card applied
      await this.trackCartEvent(cart.id, 'gift_card_applied', {
        giftCardCode,
        amount: giftCard.balance,
        userId,
        sessionId
      });

      res.status(200).json({
        success: true,
        message: 'Gift card applied successfully',
        data: {
          giftCard,
          cart: cart.toJSON()
        }
      });

    } catch (error) {
      logger.error('Apply gift card error:', error);
      res.status(400).json({
        success: false,
        error: error.message || 'Failed to apply gift card. Please try again.'
      });
    }
  }

  /**
   * Remove Gift Card from Cart
   * DELETE /api/v1/cart/gift-card/:giftCardId
   */
  async removeGiftCard(req, res) {
    try {
      const { giftCardId } = req.params;
      const { userId, sessionId } = req.query;

      let cart;

      if (userId) {
        cart = await Cart.findOrCreateForUser(userId);
      } else if (sessionId) {
        cart = await Cart.findOrCreateGuest(sessionId);
      } else {
        return res.status(400).json({
          success: false,
          error: 'User ID or session ID is required'
        });
      }

      // Remove gift card
      await cart.removeGiftCard(giftCardId);

      // Track gift card removed
      await this.trackCartEvent(cart.id, 'gift_card_removed', {
        giftCardId,
        userId,
        sessionId
      });

      res.status(200).json({
        success: true,
        message: 'Gift card removed successfully',
        data: {
          cart: cart.toJSON()
        }
      });

    } catch (error) {
      logger.error('Remove gift card error:', error);
      res.status(400).json({
        success: false,
        error: error.message || 'Failed to remove gift card. Please try again.'
      });
    }
  }

  /**
   * Share Cart
   * POST /api/v1/cart/share
   */
  async shareCart(req, res) {
    try {
      const { email, message } = req.body;
      const { userId, sessionId } = req.query;

      if (!email) {
        return res.status(400).json({
          success: false,
          error: 'Email is required'
        });
      }

      let cart;

      if (userId) {
        cart = await Cart.findOrCreateForUser(userId);
      } else if (sessionId) {
        cart = await Cart.findOrCreateGuest(sessionId);
      } else {
        return res.status(400).json({
          success: false,
          error: 'User ID or session ID is required'
        });
      }

      // Share cart
      const share = await cart.shareCart(email, message);

      // Send share notification
      await Notification.create({
        userId: userId || null,
        type: 'cart_shared',
        title: 'Cart Shared',
        message: `Your cart has been shared with ${email}`,
        data: {
          shareId: share.id,
          sharedWith: email,
          cartId: cart.id
        }
      });

      res.status(201).json({
        success: true,
        message: 'Cart shared successfully',
        data: { share }
      });

    } catch (error) {
      logger.error('Share cart error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to share cart. Please try again.'
      });
    }
  }

  /**
   * Merge Guest Cart with User Cart
   * POST /api/v1/cart/merge
   */
  async mergeCart(req, res) {
    try {
      const { guestCartId } = req.body;
      const { userId } = req.user;

      if (!guestCartId) {
        return res.status(400).json({
          success: false,
          error: 'Guest cart ID is required'
        });
      }

      // Merge carts
      const userCart = await Cart.mergeGuestCart(guestCartId, userId);

      // Track cart merge
      await this.trackCartEvent(userCart.id, 'cart_merged', {
        userId,
        guestCartId,
        mergedItems: userCart.getTotalItemsCount()
      });

      res.status(200).json({
        success: true,
        message: 'Cart merged successfully',
        data: {
          cart: userCart.toJSON()
        }
      });

    } catch (error) {
      logger.error('Merge cart error:', error);
      res.status(400).json({
        success: false,
        error: error.message || 'Failed to merge cart. Please try again.'
      });
    }
  }

  /**
   * Get Cart Analytics
   * GET /api/v1/cart/analytics
   */
  async getCartAnalytics(req, res) {
    try {
      const { userId, sessionId } = req.query;

      let cart;

      if (userId) {
        cart = await Cart.findOrCreateForUser(userId);
      } else if (sessionId) {
        cart = await Cart.findOrCreateGuest(sessionId);
      } else {
        return res.status(400).json({
          success: false,
          error: 'User ID or session ID is required'
        });
      }

      // Get analytics
      const analytics = await cart.getAnalytics();

      // Get cart insights
      const insights = await this.getCartInsights(cart);

      res.status(200).json({
        success: true,
        data: {
          analytics,
          insights,
          cartId: cart.id
        }
      });

    } catch (error) {
      logger.error('Get cart analytics error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve cart analytics. Please try again.'
      });
    }
  }

  /**
   * Get Cart Recommendations
   * GET /api/v1/cart/recommendations
   */
  async getCartRecommendations(req, res) {
    try {
      const { userId, sessionId } = req.query;
      const { limit = 5 } = req.query;

      let cart;

      if (userId) {
        cart = await Cart.findOrCreateForUser(userId);
      } else if (sessionId) {
        cart = await Cart.findOrCreateGuest(sessionId);
      } else {
        return res.status(400).json({
          success: false,
          error: 'User ID or session ID is required'
        });
      }

      // Get cart items
      await cart.reload({
        include: [{
          model: CartItem,
          as: 'items',
          include: ['product']
        }]
      });

      // Generate recommendations based on cart contents
      const recommendations = await this.generateCartRecommendations(cart, parseInt(limit));

      res.status(200).json({
        success: true,
        data: {
          recommendations,
          basedOn: 'cart_contents'
        }
      });

    } catch (error) {
      logger.error('Get cart recommendations error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve recommendations. Please try again.'
      });
    }
  }

  /**
   * Save Cart for Later
   * POST /api/v1/cart/save
   */
  async saveCart(req, res) {
    try {
      const { userId, sessionId } = req.query;
      const { name, notes } = req.body;

      let cart;

      if (userId) {
        cart = await Cart.findOrCreateForUser(userId);
      } else if (sessionId) {
        cart = await Cart.findOrCreateGuest(sessionId);
      } else {
        return res.status(400).json({
          success: false,
          error: 'User ID or session ID is required'
        });
      }

      // Create saved cart record
      const savedCart = await CartNote.create({
        cartId: cart.id,
        type: 'saved',
        name: name || `Saved Cart ${new Date().toISOString()}`,
        notes,
        createdBy: userId
      });

      // Track cart saved
      await this.trackCartEvent(cart.id, 'cart_saved', {
        userId,
        sessionId,
        savedCartId: savedCart.id
      });

      res.status(201).json({
        success: true,
        message: 'Cart saved for later',
        data: { savedCart }
      });

    } catch (error) {
      logger.error('Save cart error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to save cart. Please try again.'
      });
    }
  }

  /**
   * Get Saved Carts
   * GET /api/v1/cart/saved
   */
  async getSavedCarts(req, res) {
    try {
      const { userId } = req.user;

      // Get saved carts
      const savedCarts = await CartNote.findAll({
        where: {
          createdBy: userId,
          type: 'saved'
        },
        include: [{
          model: Cart,
          as: 'cart',
          include: [{
            model: CartItem,
            as: 'items',
            include: ['product']
          }]
        }],
        order: [['createdAt', 'DESC']],
        limit: 10
      });

      res.status(200).json({
        success: true,
        data: {
          savedCarts
        }
      });

    } catch (error) {
      logger.error('Get saved carts error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve saved carts. Please try again.'
      });
    }
  }

  /**
   * Load Saved Cart
   * POST /api/v1/cart/load/:savedCartId
   */
  async loadSavedCart(req, res) {
    try {
      const { savedCartId } = req.params;
      const { userId } = req.user;

      // Find saved cart
      const savedCart = await CartNote.findOne({
        where: {
          id: savedCartId,
          createdBy: userId,
          type: 'saved'
        },
        include: [{
          model: Cart,
          as: 'cart',
          include: ['items']
        }]
      });

      if (!savedCart) {
        return res.status(404).json({
          success: false,
          error: 'Saved cart not found'
        });
      }

      // Get or create current cart
      const currentCart = await Cart.findOrCreateForUser(userId);

      // Clear current cart
      await currentCart.clearCart();

      // Load saved cart items
      for (const item of savedCart.cart.items) {
        await currentCart.addItem(
          item.productId,
          item.quantity,
          item.variantId,
          item.options
        );
      }

      // Track cart loaded
      await this.trackCartEvent(currentCart.id, 'saved_cart_loaded', {
        userId,
        savedCartId,
        loadedItems: currentCart.getTotalItemsCount()
      });

      res.status(200).json({
        success: true,
        message: 'Saved cart loaded successfully',
        data: {
          cart: currentCart.toJSON()
        }
      });

    } catch (error) {
      logger.error('Load saved cart error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to load saved cart. Please try again.'
      });
    }
  }

  /**
   * Delete Saved Cart
   * DELETE /api/v1/cart/saved/:savedCartId
   */
  async deleteSavedCart(req, res) {
    try {
      const { savedCartId } = req.params;
      const { userId } = req.user;

      // Find and delete saved cart
      const deleted = await CartNote.destroy({
        where: {
          id: savedCartId,
          createdBy: userId,
          type: 'saved'
        }
      });

      if (deleted === 0) {
        return res.status(404).json({
          success: false,
          error: 'Saved cart not found'
        });
      }

      res.status(200).json({
        success: true,
        message: 'Saved cart deleted successfully'
      });

    } catch (error) {
      logger.error('Delete saved cart error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to delete saved cart. Please try again.'
      });
    }
  }

  /**
   * Get Cart Insights
   */
  async getCartInsights(cart) {
    const insights = {
      totalValue: cart.totalAmount,
      itemCount: cart.getTotalItemsCount(),
      averageItemValue: cart.getTotalItemsCount() > 0 ? cart.totalAmount / cart.getTotalItemsCount() : 0,
      shippingCost: cart.shippingCost,
      taxAmount: cart.taxAmount,
      discountAmount: cart.discountAmount,
      estimatedDelivery: this.estimateDelivery(cart),
      freeShippingProgress: this.calculateFreeShippingProgress(cart),
      recommendations: await this.getCartRecommendations(cart),
      popularAdditions: await this.getPopularAdditions(cart),
      bundleSuggestions: await this.getBundleSuggestions(cart)
    };

    return insights;
  }

  /**
   * Generate Cart Recommendations
   */
  async generateCartRecommendations(cart, limit = 5) {
    const recommendations = [];

    // Get frequently bought together products
    for (const item of cart.items) {
      const relatedProducts = await Product.findAll({
        where: {
          id: { [Op.ne]: item.productId },
          isActive: true,
          stockQuantity: { [Op.gt]: 0 }
        },
        include: [{
          model: ProductImage,
          as: 'images',
          where: { isPrimary: true },
          required: false
        }],
        limit: Math.ceil(limit / cart.items.length),
        order: [['popularityScore', 'DESC']]
      });

      recommendations.push(...relatedProducts);
    }

    // Remove duplicates and limit
    const uniqueRecommendations = recommendations
      .filter((product, index, self) => self.findIndex(p => p.id === product.id) === index)
      .slice(0, limit);

    return uniqueRecommendations;
  }

  /**
   * Estimate Delivery
   */
  estimateDelivery(cart) {
    const baseDays = cart.shippingMethod === 'express' ? 2 : 5;
    const weightDays = Math.ceil(cart.totalWeight / 10); // Extra day for every 10kg
    const totalDays = baseDays + weightDays;

    const estimatedDate = new Date();
    estimatedDate.setDate(estimatedDate.getDate() + totalDays);

    return {
      estimatedDate,
      days: totalDays,
      method: cart.shippingMethod
    };
  }

  /**
   * Calculate Free Shipping Progress
   */
  calculateFreeShippingProgress(cart) {
    const progress = Math.min(cart.subtotal / cart.freeShippingThreshold, 1);
    const remaining = Math.max(0, cart.freeShippingThreshold - cart.subtotal);

    return {
      progress: progress * 100,
      remaining,
      threshold: cart.freeShippingThreshold,
      isFree: cart.subtotal >= cart.freeShippingThreshold
    };
  }

  /**
   * Get Popular Additions
   */
  async getPopularAdditions(cart) {
    // Get products that are frequently added to carts with similar items
    const categoryIds = [...new Set(cart.items.map(item => item.product.categoryId).filter(Boolean))];

    const popularAdditions = await Product.findAll({
      where: {
        categoryId: { [Op.in]: categoryIds },
        isActive: true,
        stockQuantity: { [Op.gt]: 0 }
      },
      attributes: [
        'id',
        'name',
        'price',
        [sequelize.fn('COUNT', sequelize.col('order_items.id')), 'purchaseCount']
      ],
      include: [{
        model: ProductImage,
        as: 'images',
        where: { isPrimary: true },
        required: false
      }],
      group: ['Product.id'],
      order: [[sequelize.fn('COUNT', sequelize.col('order_items.id')), 'DESC']],
      limit: 5,
      subQuery: false
    });

    return popularAdditions;
  }

  /**
   * Get Bundle Suggestions
   */
  async getBundleSuggestions(cart) {
    // Suggest product bundles based on cart contents
    const bundles = [];

    // Look for complementary products
    for (const item of cart.items) {
      const complementaryProducts = await Product.findAll({
        where: {
          id: { [Op.ne]: item.productId },
          isActive: true,
          stockQuantity: { [Op.gt]: 0 }
        },
        include: [{
          model: ProductImage,
          as: 'images',
          where: { isPrimary: true },
          required: false
        }],
        limit: 2,
        order: [['popularityScore', 'DESC']]
      });

      if (complementaryProducts.length > 0) {
        bundles.push({
          mainProduct: item.product,
          suggestedProducts: complementaryProducts,
          discount: 10 // Bundle discount percentage
        });
      }
    }

    return bundles.slice(0, 3);
  }

  /**
   * Track Cart Event
   */
  async trackCartEvent(cartId, event, data = {}) {
    try {
      await CartAnalytics.create({
        cartId,
        event,
        data,
        createdAt: new Date()
      });

    } catch (error) {
      logger.error('Track cart event error:', error);
    }
  }
}

module.exports = new CartController();

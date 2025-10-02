'use strict';
const { Model, Op } = require('sequelize');
const { v4: uuidv4 } = require('uuid');
const crypto = require('crypto');

module.exports = (sequelize, DataTypes) => {
  class Cart extends Model {
    /**
     * Helper method for defining associations.
     */
    static associate(models) {
      // Define associations here
      Cart.belongsTo(models.User, {
        foreignKey: 'userId',
        as: 'user',
        onDelete: 'CASCADE'
      });

      Cart.hasMany(models.CartItem, {
        foreignKey: 'cartId',
        as: 'items',
        onDelete: 'CASCADE',
        hooks: true
      });

      Cart.hasMany(models.CartDiscount, {
        foreignKey: 'cartId',
        as: 'discounts',
        onDelete: 'CASCADE',
        hooks: true
      });

      Cart.hasMany(models.CartCoupon, {
        foreignKey: 'cartId',
        as: 'coupons',
        onDelete: 'CASCADE',
        hooks: true
      });

      Cart.hasMany(models.CartGiftCard, {
        foreignKey: 'cartId',
        as: 'giftCards',
        onDelete: 'CASCADE',
        hooks: true
      });

      Cart.hasMany(models.CartNote, {
        foreignKey: 'cartId',
        as: 'notes',
        onDelete: 'CASCADE',
        hooks: true
      });

      Cart.hasMany(models.CartShare, {
        foreignKey: 'cartId',
        as: 'shares',
        onDelete: 'CASCADE',
        hooks: true
      });

      Cart.hasMany(models.CartAnalytics, {
        foreignKey: 'cartId',
        as: 'analytics',
        onDelete: 'CASCADE',
        hooks: true
      });

      // Guest cart associations
      Cart.belongsTo(models.Cart, {
        foreignKey: 'mergedFromCartId',
        as: 'mergedFromCart',
        onDelete: 'SET NULL'
      });

      Cart.hasMany(models.Cart, {
        foreignKey: 'mergedIntoCartId',
        as: 'mergedCarts',
        onDelete: 'SET NULL'
      });
    }

    /**
     * Static methods
     */

    // Find or create cart for user
    static async findOrCreateForUser(userId) {
      let cart = await this.findOne({
        where: { userId },
        include: [{
          model: sequelize.models.CartItem,
          as: 'items',
          include: [{
            model: sequelize.models.Product,
            as: 'product',
            include: [{
              model: sequelize.models.ProductImage,
              as: 'images',
              where: { isPrimary: true },
              required: false
            }]
          }]
        }]
      });

      if (!cart) {
        cart = await this.create({ userId });
      }

      return cart;
    }

    // Find or create guest cart
    static async findOrCreateGuest(sessionId) {
      let cart = await this.findOne({
        where: {
          sessionId,
          userId: null
        },
        include: [{
          model: sequelize.models.CartItem,
          as: 'items',
          include: [{
            model: sequelize.models.Product,
            as: 'product',
            include: [{
              model: sequelize.models.ProductImage,
              as: 'images',
              where: { isPrimary: true },
              required: false
            }]
          }]
        }]
      });

      if (!cart) {
        cart = await this.create({
          sessionId,
          guestToken: crypto.randomBytes(32).toString('hex')
        });
      }

      return cart;
    }

    // Merge guest cart with user cart
    static async mergeGuestCart(guestCartId, userId) {
      const guestCart = await this.findByPk(guestCartId, {
        include: [{
          model: sequelize.models.CartItem,
          as: 'items'
        }]
      });

      if (!guestCart || guestCart.userId) {
        throw new Error('Invalid guest cart');
      }

      const userCart = await this.findOrCreateForUser(userId);

      // Move items from guest cart to user cart
      for (const item of guestCart.items) {
        const existingItem = await sequelize.models.CartItem.findOne({
          where: {
            cartId: userCart.id,
            productId: item.productId,
            variantId: item.variantId
          }
        });

        if (existingItem) {
          existingItem.quantity += item.quantity;
          await existingItem.save();
        } else {
          item.cartId = userCart.id;
          await item.save();
        }
      }

      // Update guest cart as merged
      guestCart.mergedIntoCartId = userCart.id;
      guestCart.mergedAt = new Date();
      await guestCart.save();

      return userCart;
    }

    /**
     * Instance methods
     */

    // Generate guest token
    generateGuestToken() {
      return crypto.randomBytes(32).toString('hex');
    }

    // Get cart items
    getItems() {
      return this.items || [];
    }

    // Get total items count
    getTotalItemsCount() {
      return this.items?.reduce((sum, item) => sum + item.quantity, 0) || 0;
    }

    // Calculate subtotal
    calculateSubtotal() {
      return this.items?.reduce((sum, item) => sum + (item.price * item.quantity), 0) || 0;
    }

    // Calculate total weight
    calculateTotalWeight() {
      return this.items?.reduce((sum, item) => sum + (item.weight * item.quantity), 0) || 0;
    }

    // Get applied discounts
    getAppliedDiscounts() {
      return this.discounts?.filter(discount => discount.isActive) || [];
    }

    // Get applied coupons
    getAppliedCoupons() {
      return this.coupons?.filter(coupon => coupon.isActive) || [];
    }

    // Get applied gift cards
    getAppliedGiftCards() {
      return this.giftCards?.filter(giftCard => giftCard.isActive) || [];
    }

    // Calculate discount amount
    calculateDiscountAmount() {
      let totalDiscount = 0;

      // Coupon discounts
      for (const coupon of this.getAppliedCoupons()) {
        if (coupon.type === 'percentage') {
          totalDiscount += this.subtotal * (coupon.value / 100);
        } else {
          totalDiscount += coupon.value;
        }
      }

      // Gift card discounts
      for (const giftCard of this.getAppliedGiftCards()) {
        totalDiscount += Math.min(giftCard.amount, this.subtotal - totalDiscount);
      }

      return Math.min(totalDiscount, this.subtotal);
    }

    // Calculate tax amount
    calculateTaxAmount() {
      const taxableAmount = this.subtotal - this.discountAmount;
      return taxableAmount * (this.taxRate / 100);
    }

    // Calculate shipping cost
    calculateShippingCost() {
      if (this.shippingMethod === 'free' || this.subtotal >= this.freeShippingThreshold) {
        return 0;
      }

      let shippingCost = this.shippingMethod === 'express' ? 25 : 10;

      // Weight-based shipping
      if (this.totalWeight > 5) {
        shippingCost += (this.totalWeight - 5) * 2;
      }

      return shippingCost;
    }

    // Calculate total amount
    calculateTotalAmount() {
      return this.subtotal - this.discountAmount + this.taxAmount + this.shippingCost;
    }

    // Check if cart is empty
    isEmpty() {
      return this.items?.length === 0 || this.getTotalItemsCount() === 0;
    }

    // Check if cart is valid for checkout
    isValidForCheckout() {
      if (this.isEmpty()) return false;

      // Check if all items are available
      for (const item of this.items) {
        if (item.quantity > item.product.stockQuantity) {
          return false;
        }
        if (!item.product.isActive) {
          return false;
        }
      }

      return true;
    }

    // Get cart summary
    getSummary() {
      return {
        id: this.id,
        userId: this.userId,
        sessionId: this.sessionId,
        totalItems: this.getTotalItemsCount(),
        subtotal: this.subtotal,
        discountAmount: this.discountAmount,
        taxAmount: this.taxAmount,
        shippingCost: this.shippingCost,
        totalAmount: this.totalAmount,
        isEmpty: this.isEmpty(),
        isValidForCheckout: this.isValidForCheckout(),
        createdAt: this.createdAt,
        updatedAt: this.updatedAt
      };
    }

    // Add item to cart
    async addItem(productId, quantity = 1, variantId = null, options = {}) {
      // Find existing item
      let cartItem = await sequelize.models.CartItem.findOne({
        where: {
          cartId: this.id,
          productId,
          variantId
        }
      });

      if (cartItem) {
        cartItem.quantity += quantity;
        await cartItem.save();
      } else {
        const product = await sequelize.models.Product.findByPk(productId);
        if (!product) {
          throw new Error('Product not found');
        }

        if (quantity > product.stockQuantity) {
          throw new Error('Insufficient stock');
        }

        cartItem = await sequelize.models.CartItem.create({
          cartId: this.id,
          productId,
          variantId,
          quantity,
          price: product.price,
          weight: product.weight,
          options
        });
      }

      // Recalculate cart totals
      await this.recalculateTotals();

      return cartItem;
    }

    // Update item quantity
    async updateItemQuantity(productId, quantity, variantId = null) {
      const cartItem = await sequelize.models.CartItem.findOne({
        where: {
          cartId: this.id,
          productId,
          variantId
        }
      });

      if (!cartItem) {
        throw new Error('Item not found in cart');
      }

      if (quantity <= 0) {
        await cartItem.destroy();
      } else {
        const product = await sequelize.models.Product.findByPk(productId);
        if (quantity > product.stockQuantity) {
          throw new Error('Insufficient stock');
        }

        cartItem.quantity = quantity;
        await cartItem.save();
      }

      // Recalculate cart totals
      await this.recalculateTotals();

      return cartItem;
    }

    // Remove item from cart
    async removeItem(productId, variantId = null) {
      const deleted = await sequelize.models.CartItem.destroy({
        where: {
          cartId: this.id,
          productId,
          variantId
        }
      });

      if (deleted === 0) {
        throw new Error('Item not found in cart');
      }

      // Recalculate cart totals
      await this.recalculateTotals();

      return true;
    }

    // Clear cart
    async clearCart() {
      await sequelize.models.CartItem.destroy({
        where: { cartId: this.id }
      });

      await this.recalculateTotals();
      return true;
    }

    // Apply coupon
    async applyCoupon(couponCode) {
      const coupon = await sequelize.models.Coupon.findOne({
        where: {
          code: couponCode,
          isActive: true,
          startDate: { [Op.lte]: new Date() },
          endDate: { [Op.gte]: new Date() }
        }
      });

      if (!coupon) {
        throw new Error('Invalid or expired coupon');
      }

      // Check if coupon is already applied
      const existingCoupon = await sequelize.models.CartCoupon.findOne({
        where: {
          cartId: this.id,
          couponId: coupon.id,
          isActive: true
        }
      });

      if (existingCoupon) {
        throw new Error('Coupon already applied');
      }

      // Check minimum order amount
      if (this.subtotal < coupon.minimumAmount) {
        throw new Error(`Minimum order amount of ${coupon.minimumAmount} required`);
      }

      // Apply coupon
      await sequelize.models.CartCoupon.create({
        cartId: this.id,
        couponId: coupon.id,
        code: couponCode,
        discountType: coupon.type,
        discountValue: coupon.value,
        isActive: true
      });

      await this.recalculateTotals();
      return coupon;
    }

    // Remove coupon
    async removeCoupon(couponId) {
      const deleted = await sequelize.models.CartCoupon.destroy({
        where: {
          cartId: this.id,
          couponId,
          isActive: true
        }
      });

      if (deleted === 0) {
        throw new Error('Coupon not found in cart');
      }

      await this.recalculateTotals();
      return true;
    }

    // Apply gift card
    async applyGiftCard(giftCardCode) {
      const giftCard = await sequelize.models.GiftCard.findOne({
        where: {
          code: giftCardCode,
          isActive: true,
          balance: { [Op.gt]: 0 }
        }
      });

      if (!giftCard) {
        throw new Error('Invalid gift card');
      }

      // Check if gift card is already applied
      const existingGiftCard = await sequelize.models.CartGiftCard.findOne({
        where: {
          cartId: this.id,
          giftCardId: giftCard.id,
          isActive: true
        }
      });

      if (existingGiftCard) {
        throw new Error('Gift card already applied');
      }

      // Apply gift card
      await sequelize.models.CartGiftCard.create({
        cartId: this.id,
        giftCardId: giftCard.id,
        code: giftCardCode,
        amount: giftCard.balance,
        isActive: true
      });

      await this.recalculateTotals();
      return giftCard;
    }

    // Remove gift card
    async removeGiftCard(giftCardId) {
      const deleted = await sequelize.models.CartGiftCard.destroy({
        where: {
          cartId: this.id,
          giftCardId,
          isActive: true
        }
      });

      if (deleted === 0) {
        throw new Error('Gift card not found in cart');
      }

      await this.recalculateTotals();
      return true;
    }

    // Recalculate cart totals
    async recalculateTotals() {
      this.subtotal = this.calculateSubtotal();
      this.discountAmount = this.calculateDiscountAmount();
      this.taxAmount = this.calculateTaxAmount();
      this.shippingCost = this.calculateShippingCost();
      this.totalAmount = this.calculateTotalAmount();
      this.totalWeight = this.calculateTotalWeight();
      this.totalItems = this.getTotalItemsCount();

      await this.save({
        fields: [
          'subtotal',
          'discountAmount',
          'taxAmount',
          'shippingCost',
          'totalAmount',
          'totalWeight',
          'totalItems'
        ]
      });
    }

    // Convert to order
    async convertToOrder(orderData) {
      if (!this.isValidForCheckout()) {
        throw new Error('Cart is not valid for checkout');
      }

      // Create order
      const order = await sequelize.models.Order.create({
        ...orderData,
        subtotal: this.subtotal,
        discountAmount: this.discountAmount,
        taxAmount: this.taxAmount,
        shippingCost: this.shippingCost,
        totalAmount: this.totalAmount,
        totalWeight: this.totalWeight,
        totalItems: this.totalItems
      });

      // Create order items
      for (const item of this.items) {
        await sequelize.models.OrderItem.create({
          orderId: order.id,
          productId: item.productId,
          variantId: item.variantId,
          quantity: item.quantity,
          price: item.price,
          totalPrice: item.price * item.quantity,
          weight: item.weight,
          options: item.options
        });

        // Update product stock
        await sequelize.models.Product.decrement('stockQuantity', {
          by: item.quantity,
          where: { id: item.productId }
        });
      }

      // Clear cart after successful order
      await this.clearCart();

      return order;
    }

    // Share cart
    async shareCart(email, message = null) {
      const shareToken = crypto.randomBytes(32).toString('hex');
      const expiresAt = new Date();
      expiresAt.setDate(expiresAt.getDate() + 7); // Expires in 7 days

      const share = await sequelize.models.CartShare.create({
        cartId: this.id,
        shareToken,
        sharedBy: this.userId,
        sharedWith: email,
        message,
        expiresAt,
        isActive: true
      });

      return share;
    }

    // Get cart analytics
    async getAnalytics() {
      const analytics = await sequelize.models.CartAnalytics.findAll({
        where: { cartId: this.id },
        order: [['createdAt', 'DESC']],
        limit: 10
      });

      return analytics;
    }

    // Format cart data for API response
    toJSON() {
      const values = super.toJSON();

      // Add computed fields
      values.totalItemsCount = this.getTotalItemsCount();
      values.subtotal = this.subtotal;
      values.discountAmount = this.discountAmount;
      values.taxAmount = this.taxAmount;
      values.shippingCost = this.shippingCost;
      values.totalAmount = this.totalAmount;
      values.totalWeight = this.totalWeight;
      values.isEmpty = this.isEmpty();
      values.isValidForCheckout = this.isValidForCheckout();
      values.summary = this.getSummary();
      values.appliedDiscounts = this.getAppliedDiscounts();
      values.appliedCoupons = this.getAppliedCoupons();
      values.appliedGiftCards = this.getAppliedGiftCards();

      return values;
    }
  }

  Cart.init({
    id: {
      type: DataTypes.UUID,
      defaultValue: uuidv4,
      primaryKey: true,
      allowNull: false
    },
    userId: {
      type: DataTypes.UUID,
      allowNull: true,
      references: {
        model: 'Users',
        key: 'id'
      }
    },
    sessionId: {
      type: DataTypes.STRING,
      allowNull: true,
      validate: {
        len: {
          args: [10, 255],
          msg: 'Session ID must be between 10 and 255 characters'
        }
      }
    },
    guestToken: {
      type: DataTypes.STRING,
      allowNull: true,
      unique: {
        msg: 'Guest token already exists'
      }
    },
    subtotal: {
      type: DataTypes.DECIMAL(10, 2),
      defaultValue: 0,
      allowNull: false,
      validate: {
        min: {
          args: 0,
          msg: 'Subtotal cannot be negative'
        }
      }
    },
    discountAmount: {
      type: DataTypes.DECIMAL(10, 2),
      defaultValue: 0,
      allowNull: false,
      validate: {
        min: {
          args: 0,
          msg: 'Discount amount cannot be negative'
        }
      }
    },
    taxAmount: {
      type: DataTypes.DECIMAL(10, 2),
      defaultValue: 0,
      allowNull: false,
      validate: {
        min: {
          args: 0,
          msg: 'Tax amount cannot be negative'
        }
      }
    },
    shippingCost: {
      type: DataTypes.DECIMAL(10, 2),
      defaultValue: 0,
      allowNull: false,
      validate: {
        min: {
          args: 0,
          msg: 'Shipping cost cannot be negative'
        }
      }
    },
    totalAmount: {
      type: DataTypes.DECIMAL(10, 2),
      defaultValue: 0,
      allowNull: false,
      validate: {
        min: {
          args: 0,
          msg: 'Total amount cannot be negative'
        }
      }
    },
    taxRate: {
      type: DataTypes.DECIMAL(5, 2),
      defaultValue: 8.5,
      allowNull: false,
      validate: {
        min: {
          args: 0,
          msg: 'Tax rate cannot be negative'
        },
        max: {
          args: 100,
          msg: 'Tax rate cannot exceed 100%'
        }
      }
    },
    shippingMethod: {
      type: DataTypes.ENUM('standard', 'express', 'free'),
      defaultValue: 'standard',
      allowNull: false
    },
    freeShippingThreshold: {
      type: DataTypes.DECIMAL(10, 2),
      defaultValue: 100,
      allowNull: false,
      validate: {
        min: {
          args: 0,
          msg: 'Free shipping threshold cannot be negative'
        }
      }
    },
    totalWeight: {
      type: DataTypes.DECIMAL(8, 3),
      defaultValue: 0,
      allowNull: false,
      validate: {
        min: {
          args: 0,
          msg: 'Total weight cannot be negative'
        }
      }
    },
    totalItems: {
      type: DataTypes.INTEGER,
      defaultValue: 0,
      allowNull: false,
      validate: {
        min: {
          args: 0,
          msg: 'Total items cannot be negative'
        }
      }
    },
    currency: {
      type: DataTypes.STRING,
      defaultValue: 'USD',
      allowNull: false,
      validate: {
        len: {
          args: [3, 3],
          msg: 'Currency must be 3 characters'
        }
      }
    },
    mergedIntoCartId: {
      type: DataTypes.UUID,
      allowNull: true,
      references: {
        model: 'Carts',
        key: 'id'
      }
    },
    mergedFromCartId: {
      type: DataTypes.UUID,
      allowNull: true,
      references: {
        model: 'Carts',
        key: 'id'
      }
    },
    mergedAt: {
      type: DataTypes.DATE,
      allowNull: true
    },
    abandonedAt: {
      type: DataTypes.DATE,
      allowNull: true
    },
    recoveredAt: {
      type: DataTypes.DATE,
      allowNull: true
    },
    lastActivityAt: {
      type: DataTypes.DATE,
      allowNull: true
    },
    expiresAt: {
      type: DataTypes.DATE,
      allowNull: true
    },
    metadata: {
      type: DataTypes.JSON,
      defaultValue: {},
      allowNull: false
    },
    createdAt: {
      type: DataTypes.DATE,
      allowNull: false
    },
    updatedAt: {
      type: DataTypes.DATE,
      allowNull: false
    },
    deletedAt: {
      type: DataTypes.DATE,
      allowNull: true
    }
  }, {
    sequelize,
    modelName: 'Cart',
    tableName: 'Carts',
    timestamps: true,
    paranoid: true,
    indexes: [
      {
        fields: ['userId']
      },
      {
        fields: ['sessionId']
      },
      {
        fields: ['guestToken']
      },
      {
        fields: ['mergedIntoCartId']
      },
      {
        fields: ['mergedFromCartId']
      },
      {
        fields: ['abandonedAt']
      },
      {
        fields: ['lastActivityAt']
      },
      {
        fields: ['createdAt']
      }
    ]
  });

  // Hooks
  Cart.beforeCreate(async (cart) => {
    if (!cart.guestToken && !cart.userId) {
      cart.guestToken = cart.generateGuestToken();
    }

    // Set expiration for guest carts (30 days)
    if (!cart.userId) {
      const expiresAt = new Date();
      expiresAt.setDate(expiresAt.getDate() + 30);
      cart.expiresAt = expiresAt;
    }
  });

  Cart.afterCreate(async (cart) => {
    // Track cart creation analytics
    await sequelize.models.CartAnalytics.create({
      cartId: cart.id,
      event: 'cart_created',
      data: {
        userId: cart.userId,
        sessionId: cart.sessionId,
        source: 'new_cart'
      }
    });
  });

  Cart.afterUpdate(async (cart) => {
    // Track cart updates
    if (cart.changed('lastActivityAt')) {
      await sequelize.models.CartAnalytics.create({
        cartId: cart.id,
        event: 'cart_updated',
        data: {
          totalAmount: cart.totalAmount,
          totalItems: cart.totalItems
        }
      });
    }

    // Mark as abandoned if inactive for 24 hours
    if (cart.changed('lastActivityAt')) {
      const twentyFourHoursAgo = new Date();
      twentyFourHoursAgo.setHours(twentyFourHoursAgo.getHours() - 24);

      if (cart.lastActivityAt < twentyFourHoursAgo && !cart.abandonedAt) {
        cart.abandonedAt = new Date();
        await cart.save({ fields: ['abandonedAt'] });

        // Send abandonment notification
        if (cart.userId) {
          await sequelize.models.Notification.create({
            userId: cart.userId,
            type: 'cart_abandoned',
            title: 'Cart Abandoned',
            message: 'Your cart items are waiting for you!',
            data: {
              cartId: cart.id,
              totalAmount: cart.totalAmount,
              totalItems: cart.totalItems
            }
          });
        }
      }
    }
  });

  return Cart;
};

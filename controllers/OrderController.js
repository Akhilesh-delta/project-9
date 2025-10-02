const { Order, User, Vendor, Product, OrderItem, Address, PaymentMethod, Notification, OrderStatus } = require('../models');
const { sequelize, Op } = require('../config/database');
const { v4: uuidv4 } = require('uuid');
const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
const logger = require('../config/logger');

class OrderController {
  // ========================================
  // ORDER MANAGEMENT
  // ========================================

  /**
   * Create Order
   * POST /api/v1/orders
   */
  async createOrder(req, res) {
    const transaction = await sequelize.transaction();

    try {
      const {
        items,
        shippingAddressId,
        billingAddressId,
        paymentMethodId,
        shippingMethod = 'standard',
        couponCode,
        giftCardCode,
        notes,
        metadata
      } = req.body;
      const { userId } = req.user;

      // Validate required fields
      if (!items || !Array.isArray(items) || items.length === 0) {
        await transaction.rollback();
        return res.status(400).json({
          success: false,
          error: 'Order items are required'
        });
      }

      if (!shippingAddressId || !paymentMethodId) {
        await transaction.rollback();
        return res.status(400).json({
          success: false,
          error: 'Shipping address and payment method are required'
        });
      }

      // Validate shipping address belongs to user
      const shippingAddress = await Address.findOne({
        where: { id: shippingAddressId, userId },
        transaction
      });

      if (!shippingAddress) {
        await transaction.rollback();
        return res.status(404).json({
          success: false,
          error: 'Shipping address not found'
        });
      }

      // Validate payment method belongs to user
      const paymentMethod = await PaymentMethod.findOne({
        where: { id: paymentMethodId, userId },
        transaction
      });

      if (!paymentMethod) {
        await transaction.rollback();
        return res.status(404).json({
          success: false,
          error: 'Payment method not found'
        });
      }

      // Process order items and calculate totals
      let subtotal = 0;
      let totalWeight = 0;
      let totalItems = 0;
      const orderItems = [];

      for (const item of items) {
        const product = await Product.findByPk(item.productId, { transaction });

        if (!product) {
          await transaction.rollback();
          return res.status(404).json({
            success: false,
            error: `Product ${item.productId} not found`
          });
        }

        if (!product.isActive || product.stockQuantity < item.quantity) {
          await transaction.rollback();
          return res.status(400).json({
            success: false,
            error: `Product ${product.name} is not available in the requested quantity`
          });
        }

        const itemTotal = product.price * item.quantity;
        subtotal += itemTotal;
        totalWeight += product.weight * item.quantity;
        totalItems += item.quantity;

        orderItems.push({
          productId: product.id,
          quantity: item.quantity,
          price: product.price,
          totalPrice: itemTotal,
          weight: product.weight
        });
      }

      // Apply coupon if provided
      let discountAmount = 0;
      let couponId = null;

      if (couponCode) {
        const coupon = await Coupon.findOne({
          where: {
            code: couponCode,
            isActive: true,
            startDate: { [Op.lte]: new Date() },
            endDate: { [Op.gte]: new Date() }
          },
          transaction
        });

        if (coupon) {
          if (subtotal >= coupon.minimumAmount) {
            if (coupon.type === 'percentage') {
              discountAmount = subtotal * (coupon.value / 100);
            } else {
              discountAmount = coupon.value;
            }
            couponId = coupon.id;
          }
        }
      }

      // Apply gift card if provided
      let giftCardId = null;

      if (giftCardCode) {
        const giftCard = await GiftCard.findOne({
          where: {
            code: giftCardCode,
            isActive: true,
            balance: { [Op.gt]: 0 }
          },
          transaction
        });

        if (giftCard) {
          const giftCardDiscount = Math.min(giftCard.balance, subtotal - discountAmount);
          discountAmount += giftCardDiscount;
          giftCardId = giftCard.id;
        }
      }

      // Calculate tax and shipping
      const taxRate = 8.5; // This should be calculated based on shipping address
      const taxAmount = (subtotal - discountAmount) * (taxRate / 100);

      let shippingCost = 0;
      if (shippingMethod !== 'free') {
        shippingCost = shippingMethod === 'express' ? 25 : 10;
        if (totalWeight > 5) {
          shippingCost += (totalWeight - 5) * 2;
        }
      }

      const totalAmount = subtotal - discountAmount + taxAmount + shippingCost;

      // Get vendor (assuming single vendor for now)
      const vendor = await Vendor.findByPk(orderItems[0].productId, { transaction });

      // Create order
      const order = await Order.create({
        userId,
        vendorId: vendor.id,
        shippingAddressId,
        billingAddressId,
        paymentMethodId,
        subtotal,
        discountAmount,
        taxAmount,
        shippingCost,
        totalAmount,
        taxRate,
        shippingMethod,
        totalWeight,
        totalItems,
        notes,
        metadata,
        couponId,
        giftCardId
      }, { transaction });

      // Create order items
      for (const item of orderItems) {
        await OrderItem.create({
          ...item,
          orderId: order.id
        }, { transaction });
      }

      // Update product stock
      for (const item of orderItems) {
        await Product.decrement('stockQuantity', {
          by: item.quantity,
          where: { id: item.productId },
          transaction
        });
      }

      // Process payment
      const paymentResult = await this.processPayment(order, paymentMethod, totalAmount);

      if (!paymentResult.success) {
        await transaction.rollback();
        return res.status(400).json({
          success: false,
          error: 'Payment failed. Please try again.'
        });
      }

      // Update order payment status
      order.paymentStatus = 'paid';
      order.paidAt = new Date();
      await order.save({ transaction });

      // Create initial order status
      await OrderStatus.create({
        orderId: order.id,
        status: 'pending',
        notes: 'Order created and payment confirmed',
        changedBy: userId
      }, { transaction });

      await transaction.commit();

      // Send notifications
      await this.sendOrderNotifications(order);

      res.status(201).json({
        success: true,
        message: 'Order created successfully',
        data: {
          order,
          paymentResult: paymentResult.data
        }
      });

    } catch (error) {
      await transaction.rollback();
      logger.error('Create order error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to create order. Please try again.'
      });
    }
  }

  /**
   * Get User Orders
   * GET /api/v1/orders
   */
  async getOrders(req, res) {
    try {
      const { userId } = req.user;
      const {
        page = 1,
        limit = 10,
        status,
        vendor,
        startDate,
        endDate
      } = req.query;

      // Build where clause
      const whereClause = { userId };

      if (status) {
        whereClause.status = status;
      }

      if (vendor) {
        whereClause.vendorId = vendor;
      }

      if (startDate || endDate) {
        whereClause.createdAt = {};
        if (startDate) whereClause.createdAt[Op.gte] = new Date(startDate);
        if (endDate) whereClause.createdAt[Op.lte] = new Date(endDate);
      }

      // Get orders
      const orders = await Order.findAndCountAll({
        where: whereClause,
        include: [
          {
            model: Vendor,
            as: 'vendor',
            attributes: ['id', 'storeName', 'storeLogo']
          },
          {
            model: OrderItem,
            as: 'items',
            include: ['product']
          },
          {
            model: Address,
            as: 'shippingAddress'
          }
        ],
        order: [['createdAt', 'DESC']],
        limit: parseInt(limit),
        offset: (page - 1) * parseInt(limit)
      });

      res.status(200).json({
        success: true,
        data: {
          orders: orders.rows,
          total: orders.count,
          page: parseInt(page),
          limit: parseInt(limit),
          totalPages: Math.ceil(orders.count / limit)
        }
      });

    } catch (error) {
      logger.error('Get orders error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve orders. Please try again.'
      });
    }
  }

  /**
   * Get Order by ID
   * GET /api/v1/orders/:id
   */
  async getOrderById(req, res) {
    try {
      const { id } = req.params;
      const { userId } = req.user;

      // Get order
      const order = await Order.findOne({
        where: { id, userId },
        include: [
          {
            model: Vendor,
            as: 'vendor'
          },
          {
            model: OrderItem,
            as: 'items',
            include: ['product']
          },
          {
            model: Address,
            as: 'shippingAddress'
          },
          {
            model: Address,
            as: 'billingAddress'
          },
          {
            model: PaymentMethod,
            as: 'paymentMethod'
          }
        ]
      });

      if (!order) {
        return res.status(404).json({
          success: false,
          error: 'Order not found'
        });
      }

      // Get order timeline
      const timeline = await order.getTimeline();

      res.status(200).json({
        success: true,
        data: {
          order,
          timeline
        }
      });

    } catch (error) {
      logger.error('Get order by ID error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve order. Please try again.'
      });
    }
  }

  /**
   * Cancel Order
   * PUT /api/v1/orders/:id/cancel
   */
  async cancelOrder(req, res) {
    try {
      const { id } = req.params;
      const { reason } = req.body;
      const { userId } = req.user;

      // Get order
      const order = await Order.findOne({
        where: { id, userId }
      });

      if (!order) {
        return res.status(404).json({
          success: false,
          error: 'Order not found'
        });
      }

      // Check if order can be cancelled
      if (!order.canBeCancelled()) {
        return res.status(400).json({
          success: false,
          error: 'Order cannot be cancelled at this stage'
        });
      }

      // Cancel order
      await order.updateStatus('cancelled', reason, userId);

      // Restore product stock
      const orderItems = await OrderItem.findAll({
        where: { orderId: id }
      });

      for (const item of orderItems) {
        await Product.increment('stockQuantity', {
          by: item.quantity,
          where: { id: item.productId }
        });
      }

      res.status(200).json({
        success: true,
        message: 'Order cancelled successfully'
      });

    } catch (error) {
      logger.error('Cancel order error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to cancel order. Please try again.'
      });
    }
  }

  /**
   * Process Payment
   */
  async processPayment(order, paymentMethod, amount) {
    try {
      // This would integrate with Stripe or other payment processors
      const paymentIntent = await stripe.paymentIntents.create({
        amount: Math.round(amount * 100), // Stripe expects cents
        currency: 'usd',
        payment_method: paymentMethod.stripePaymentMethodId,
        confirm: true,
        metadata: {
          orderId: order.id,
          userId: order.userId
        }
      });

      return {
        success: true,
        data: {
          paymentIntentId: paymentIntent.id,
          status: paymentIntent.status
        }
      };

    } catch (error) {
      logger.error('Process payment error:', error);
      return {
        success: false,
        error: error.message
      };
    }
  }

  /**
   * Send Order Notifications
   */
  async sendOrderNotifications(order) {
    try {
      // Notify customer
      await Notification.create({
        userId: order.userId,
        type: 'order_confirmed',
        title: 'Order Confirmed',
        message: `Your order #${order.orderNumber} has been confirmed.`,
        data: {
          orderId: order.id,
          orderNumber: order.orderNumber,
          totalAmount: order.totalAmount
        }
      });

      // Notify vendor
      await Notification.create({
        userId: order.vendor.userId,
        type: 'new_order',
        title: 'New Order Received',
        message: `New order #${order.orderNumber} from ${order.customer.firstName} ${order.customer.lastName}`,
        data: {
          orderId: order.id,
          orderNumber: order.orderNumber,
          customerName: `${order.customer.firstName} ${order.customer.lastName}`,
          totalAmount: order.totalAmount
        }
      });

    } catch (error) {
      logger.error('Send order notifications error:', error);
    }
  }
}

module.exports = new OrderController();

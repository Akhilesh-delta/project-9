'use strict';
const { Model, Op } = require('sequelize');
const { v4: uuidv4 } = require('uuid');

module.exports = (sequelize, DataTypes) => {
  class Order extends Model {
    /**
     * Helper method for defining associations.
     */
    static associate(models) {
      // Define associations here
      Order.belongsTo(models.User, {
        foreignKey: 'userId',
        as: 'customer',
        onDelete: 'CASCADE'
      });

      Order.belongsTo(models.Vendor, {
        foreignKey: 'vendorId',
        as: 'vendor',
        onDelete: 'CASCADE'
      });

      Order.belongsTo(models.Address, {
        foreignKey: 'shippingAddressId',
        as: 'shippingAddress',
        onDelete: 'SET NULL'
      });

      Order.belongsTo(models.Address, {
        foreignKey: 'billingAddressId',
        as: 'billingAddress',
        onDelete: 'SET NULL'
      });

      Order.belongsTo(models.PaymentMethod, {
        foreignKey: 'paymentMethodId',
        as: 'paymentMethod',
        onDelete: 'SET NULL'
      });

      Order.hasMany(models.OrderItem, {
        foreignKey: 'orderId',
        as: 'items',
        onDelete: 'CASCADE',
        hooks: true
      });

      Order.hasMany(models.OrderStatus, {
        foreignKey: 'orderId',
        as: 'statusHistory',
        onDelete: 'CASCADE',
        hooks: true
      });

      Order.hasMany(models.OrderNote, {
        foreignKey: 'orderId',
        as: 'notes',
        onDelete: 'CASCADE',
        hooks: true
      });

      Order.hasMany(models.OrderShipment, {
        foreignKey: 'orderId',
        as: 'shipments',
        onDelete: 'CASCADE',
        hooks: true
      });

      Order.hasMany(models.OrderReturn, {
        foreignKey: 'orderId',
        as: 'returns',
        onDelete: 'CASCADE',
        hooks: true
      });

      Order.hasMany(models.OrderRefund, {
        foreignKey: 'orderId',
        as: 'refunds',
        onDelete: 'CASCADE',
        hooks: true
      });

      Order.hasMany(models.OrderDispute, {
        foreignKey: 'orderId',
        as: 'disputes',
        onDelete: 'CASCADE',
        hooks: true
      });

      Order.hasMany(models.Notification, {
        foreignKey: 'orderId',
        as: 'notifications',
        onDelete: 'CASCADE',
        hooks: true
      });

      Order.hasMany(models.OrderAnalytics, {
        foreignKey: 'orderId',
        as: 'analytics',
        onDelete: 'CASCADE',
        hooks: true
      });

      // Coupon association
      Order.belongsTo(models.Coupon, {
        foreignKey: 'couponId',
        as: 'coupon',
        onDelete: 'SET NULL'
      });

      // Gift card association
      Order.belongsTo(models.GiftCard, {
        foreignKey: 'giftCardId',
        as: 'giftCard',
        onDelete: 'SET NULL'
      });

      // Loyalty points association
      Order.belongsTo(models.LoyaltyTransaction, {
        foreignKey: 'loyaltyTransactionId',
        as: 'loyaltyTransaction',
        onDelete: 'SET NULL'
      });
    }

    /**
     * Instance methods
     */

    // Generate order number
    generateOrderNumber() {
      const timestamp = Date.now();
      const random = Math.floor(Math.random() * 1000).toString().padStart(3, '0');
      return `ORD-${timestamp}-${random}`;
    }

    // Calculate subtotal
    calculateSubtotal() {
      return this.items?.reduce((sum, item) => sum + (item.price * item.quantity), 0) || 0;
    }

    // Calculate discount amount
    calculateDiscountAmount() {
      let discountAmount = 0;

      if (this.coupon) {
        if (this.coupon.type === 'percentage') {
          discountAmount += this.subtotal * (this.coupon.value / 100);
        } else {
          discountAmount += this.coupon.value;
        }
      }

      if (this.giftCard) {
        discountAmount += Math.min(this.giftCard.amount, this.subtotal - discountAmount);
      }

      return Math.min(discountAmount, this.subtotal);
    }

    // Calculate tax amount
    calculateTaxAmount() {
      const taxableAmount = this.subtotal - this.discountAmount;
      return taxableAmount * (this.taxRate / 100);
    }

    // Calculate shipping cost
    calculateShippingCost() {
      if (this.shippingMethod === 'free') return 0;

      // Base shipping cost
      let shippingCost = this.shippingMethod === 'express' ? 25 : 10;

      // Weight-based shipping
      if (this.totalWeight > 5) {
        shippingCost += (this.totalWeight - 5) * 2;
      }

      // Location-based shipping
      if (this.shippingAddress?.country === 'US' && this.shippingAddress?.state !== 'CA') {
        shippingCost += 5;
      }

      return shippingCost;
    }

    // Calculate total amount
    calculateTotalAmount() {
      return this.subtotal - this.discountAmount + this.taxAmount + this.shippingCost;
    }

    // Get order status
    getStatus() {
      return this.status;
    }

    // Get status display name
    getStatusDisplayName() {
      const statusNames = {
        pending: 'Pending Payment',
        processing: 'Processing',
        confirmed: 'Confirmed',
        preparing: 'Preparing for Shipment',
        ready_for_pickup: 'Ready for Pickup',
        picked_up: 'Picked Up',
        shipped: 'Shipped',
        in_transit: 'In Transit',
        out_for_delivery: 'Out for Delivery',
        delivered: 'Delivered',
        cancelled: 'Cancelled',
        refunded: 'Refunded',
        partially_refunded: 'Partially Refunded',
        disputed: 'Disputed',
        completed: 'Completed'
      };

      return statusNames[this.status] || this.status;
    }

    // Check if order can be cancelled
    canBeCancelled() {
      const cancellableStatuses = ['pending', 'processing', 'confirmed'];
      return cancellableStatuses.includes(this.status);
    }

    // Check if order can be refunded
    canBeRefunded() {
      const refundableStatuses = ['delivered', 'completed'];
      return refundableStatuses.includes(this.status);
    }

    // Check if order is completed
    isCompleted() {
      return ['delivered', 'completed'].includes(this.status);
    }

    // Check if order is paid
    isPaid() {
      return this.paymentStatus === 'paid';
    }

    // Get order items
    getItems() {
      return this.items || [];
    }

    // Get total items count
    getTotalItemsCount() {
      return this.items?.reduce((sum, item) => sum + item.quantity, 0) || 0;
    }

    // Get order timeline
    async getTimeline() {
      const timeline = [];

      // Add order creation
      timeline.push({
        status: 'created',
        title: 'Order Created',
        description: 'Your order has been created',
        timestamp: this.createdAt,
        icon: 'order_created'
      });

      // Add status changes
      const statusHistory = await sequelize.models.OrderStatus.findAll({
        where: { orderId: this.id },
        order: [['createdAt', 'ASC']]
      });

      timeline.push(...statusHistory.map(status => ({
        status: status.status,
        title: this.getStatusDisplayName(),
        description: status.notes || `Order status changed to ${this.getStatusDisplayName()}`,
        timestamp: status.createdAt,
        icon: `status_${status.status}`
      })));

      // Add payment status
      if (this.paymentStatus === 'paid') {
        timeline.push({
          status: 'paid',
          title: 'Payment Confirmed',
          description: 'Payment has been successfully processed',
          timestamp: this.paidAt,
          icon: 'payment_confirmed'
        });
      }

      // Add shipping information
      if (this.trackingNumber) {
        timeline.push({
          status: 'shipped',
          title: 'Shipment Created',
          description: `Tracking number: ${this.trackingNumber}`,
          timestamp: this.shippedAt,
          icon: 'shipment_created'
        });
      }

      // Add delivery information
      if (this.deliveredAt) {
        timeline.push({
          status: 'delivered',
          title: 'Order Delivered',
          description: 'Your order has been delivered',
          timestamp: this.deliveredAt,
          icon: 'order_delivered'
        });
      }

      return timeline.sort((a, b) => b.timestamp - a.timestamp);
    }

    // Update order status
    async updateStatus(newStatus, notes = null, userId = null) {
      const oldStatus = this.status;

      // Validate status transition
      if (!this.isValidStatusTransition(oldStatus, newStatus)) {
        throw new Error(`Cannot transition from ${oldStatus} to ${newStatus}`);
      }

      this.status = newStatus;

      // Update timestamps based on status
      switch (newStatus) {
        case 'processing':
          this.processingAt = new Date();
          break;
        case 'confirmed':
          this.confirmedAt = new Date();
          break;
        case 'shipped':
          this.shippedAt = new Date();
          break;
        case 'delivered':
          this.deliveredAt = new Date();
          break;
        case 'cancelled':
          this.cancelledAt = new Date();
          break;
        case 'refunded':
          this.refundedAt = new Date();
          break;
        case 'completed':
          this.completedAt = new Date();
          break;
      }

      await this.save();

      // Create status history record
      await sequelize.models.OrderStatus.create({
        orderId: this.id,
        status: newStatus,
        notes,
        changedBy: userId,
        createdAt: new Date()
      });

      // Send notifications
      await this.sendStatusNotification(oldStatus, newStatus);

      return this;
    }

    // Check if status transition is valid
    isValidStatusTransition(fromStatus, toStatus) {
      const validTransitions = {
        pending: ['cancelled', 'processing'],
        processing: ['cancelled', 'confirmed', 'preparing'],
        confirmed: ['cancelled', 'preparing', 'ready_for_pickup'],
        preparing: ['cancelled', 'ready_for_pickup', 'shipped'],
        ready_for_pickup: ['picked_up', 'cancelled'],
        picked_up: ['in_transit', 'delivered'],
        shipped: ['in_transit', 'delivered', 'cancelled'],
        in_transit: ['out_for_delivery', 'delivered'],
        out_for_delivery: ['delivered'],
        delivered: ['completed', 'refunded', 'disputed'],
        completed: ['refunded'],
        cancelled: [],
        refunded: [],
        partially_refunded: ['refunded'],
        disputed: ['cancelled', 'refunded'],
      };

      return validTransitions[fromStatus]?.includes(toStatus) || false;
    }

    // Send status notification
    async sendStatusNotification(oldStatus, newStatus) {
      const notificationData = {
        userId: this.userId,
        vendorId: this.vendorId,
        orderId: this.id,
        type: 'order_status_updated',
        title: 'Order Status Updated',
        message: `Your order #${this.orderNumber} status has been updated to ${this.getStatusDisplayName()}`,
        data: {
          orderId: this.id,
          orderNumber: this.orderNumber,
          oldStatus,
          newStatus: newStatus,
          statusDisplayName: this.getStatusDisplayName()
        }
      };

      await sequelize.models.Notification.create(notificationData);

      // Send email notification
      await this.sendEmailNotification(oldStatus, newStatus);
    }

    // Send email notification
    async sendEmailNotification(oldStatus, newStatus) {
      // This would integrate with your email service
      // For now, just log the notification
      console.log(`Email notification for order ${this.orderNumber}: ${oldStatus} -> ${newStatus}`);
    }

    // Get order summary
    getSummary() {
      return {
        orderNumber: this.orderNumber,
        status: this.status,
        statusDisplayName: this.getStatusDisplayName(),
        totalAmount: this.totalAmount,
        subtotal: this.subtotal,
        discountAmount: this.discountAmount,
        taxAmount: this.taxAmount,
        shippingCost: this.shippingCost,
        totalItems: this.getTotalItemsCount(),
        createdAt: this.createdAt,
        estimatedDelivery: this.estimatedDeliveryDate
      };
    }

    // Check if order is overdue
    isOverdue() {
      if (!this.estimatedDeliveryDate) return false;
      return new Date() > this.estimatedDeliveryDate;
    }

    // Get days until delivery
    getDaysUntilDelivery() {
      if (!this.estimatedDeliveryDate) return null;

      const diffTime = this.estimatedDeliveryDate - new Date();
      const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
      return diffDays;
    }

    // Format order data for API response
    toJSON() {
      const values = super.toJSON();

      // Add computed fields
      values.orderNumber = this.orderNumber;
      values.statusDisplayName = this.getStatusDisplayName();
      values.subtotal = this.calculateSubtotal();
      values.discountAmount = this.calculateDiscountAmount();
      values.taxAmount = this.calculateTaxAmount();
      values.shippingCost = this.calculateShippingCost();
      values.totalAmount = this.calculateTotalAmount();
      values.totalItemsCount = this.getTotalItemsCount();
      values.isPaid = this.isPaid();
      values.isCompleted = this.isCompleted();
      values.canBeCancelled = this.canBeCancelled();
      values.canBeRefunded = this.canBeRefunded();
      values.isOverdue = this.isOverdue();
      values.daysUntilDelivery = this.getDaysUntilDelivery();
      values.summary = this.getSummary();

      return values;
    }
  }

  Order.init({
    id: {
      type: DataTypes.UUID,
      defaultValue: uuidv4,
      primaryKey: true,
      allowNull: false
    },
    orderNumber: {
      type: DataTypes.STRING,
      allowNull: false,
      unique: {
        msg: 'Order number already exists'
      }
    },
    userId: {
      type: DataTypes.UUID,
      allowNull: false,
      references: {
        model: 'Users',
        key: 'id'
      }
    },
    vendorId: {
      type: DataTypes.UUID,
      allowNull: false,
      references: {
        model: 'Vendors',
        key: 'id'
      }
    },
    status: {
      type: DataTypes.ENUM(
        'pending',
        'processing',
        'confirmed',
        'preparing',
        'ready_for_pickup',
        'picked_up',
        'shipped',
        'in_transit',
        'out_for_delivery',
        'delivered',
        'cancelled',
        'refunded',
        'partially_refunded',
        'disputed',
        'completed'
      ),
      defaultValue: 'pending',
      allowNull: false
    },
    paymentStatus: {
      type: DataTypes.ENUM('pending', 'paid', 'failed', 'cancelled', 'refunded', 'partially_refunded'),
      defaultValue: 'pending',
      allowNull: false
    },
    paymentMethodId: {
      type: DataTypes.UUID,
      allowNull: true,
      references: {
        model: 'PaymentMethods',
        key: 'id'
      }
    },
    shippingAddressId: {
      type: DataTypes.UUID,
      allowNull: true,
      references: {
        model: 'Addresses',
        key: 'id'
      }
    },
    billingAddressId: {
      type: DataTypes.UUID,
      allowNull: true,
      references: {
        model: 'Addresses',
        key: 'id'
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
      defaultValue: 0,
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
    shippingMethod: {
      type: DataTypes.ENUM('standard', 'express', 'free', 'pickup'),
      defaultValue: 'standard',
      allowNull: false
    },
    trackingNumber: {
      type: DataTypes.STRING,
      allowNull: true
    },
    carrier: {
      type: DataTypes.STRING,
      allowNull: true
    },
    estimatedDeliveryDate: {
      type: DataTypes.DATE,
      allowNull: true
    },
    actualDeliveryDate: {
      type: DataTypes.DATE,
      allowNull: true
    },
    notes: {
      type: DataTypes.TEXT,
      allowNull: true
    },
    vendorNotes: {
      type: DataTypes.TEXT,
      allowNull: true
    },
    internalNotes: {
      type: DataTypes.TEXT,
      allowNull: true
    },
    couponId: {
      type: DataTypes.UUID,
      allowNull: true,
      references: {
        model: 'Coupons',
        key: 'id'
      }
    },
    giftCardId: {
      type: DataTypes.UUID,
      allowNull: true,
      references: {
        model: 'GiftCards',
        key: 'id'
      }
    },
    loyaltyTransactionId: {
      type: DataTypes.UUID,
      allowNull: true,
      references: {
        model: 'LoyaltyTransactions',
        key: 'id'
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
    source: {
      type: DataTypes.ENUM('website', 'mobile_app', 'api', 'admin_panel'),
      defaultValue: 'website',
      allowNull: false
    },
    ipAddress: {
      type: DataTypes.STRING,
      allowNull: true
    },
    userAgent: {
      type: DataTypes.TEXT,
      allowNull: true
    },
    metadata: {
      type: DataTypes.JSON,
      defaultValue: {},
      allowNull: false
    },
    // Timestamps
    paidAt: {
      type: DataTypes.DATE,
      allowNull: true
    },
    processingAt: {
      type: DataTypes.DATE,
      allowNull: true
    },
    confirmedAt: {
      type: DataTypes.DATE,
      allowNull: true
    },
    shippedAt: {
      type: DataTypes.DATE,
      allowNull: true
    },
    deliveredAt: {
      type: DataTypes.DATE,
      allowNull: true
    },
    cancelledAt: {
      type: DataTypes.DATE,
      allowNull: true
    },
    refundedAt: {
      type: DataTypes.DATE,
      allowNull: true
    },
    completedAt: {
      type: DataTypes.DATE,
      allowNull: true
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
    modelName: 'Order',
    tableName: 'Orders',
    timestamps: true,
    paranoid: true,
    indexes: [
      {
        unique: true,
        fields: ['orderNumber']
      },
      {
        fields: ['userId']
      },
      {
        fields: ['vendorId']
      },
      {
        fields: ['status']
      },
      {
        fields: ['paymentStatus']
      },
      {
        fields: ['createdAt']
      },
      {
        fields: ['estimatedDeliveryDate']
      },
      {
        fields: ['totalAmount']
      },
      {
        fields: ['shippingAddressId']
      },
      {
        fields: ['billingAddressId']
      }
    ]
  });

  // Hooks
  Order.beforeCreate(async (order) => {
    // Generate order number
    order.orderNumber = order.generateOrderNumber();

    // Calculate totals
    order.subtotal = order.calculateSubtotal();
    order.discountAmount = order.calculateDiscountAmount();
    order.taxAmount = order.calculateTaxAmount();
    order.shippingCost = order.calculateShippingCost();
    order.totalAmount = order.calculateTotalAmount();
    order.totalItems = order.getTotalItemsCount();
  });

  Order.afterCreate(async (order) => {
    // Create initial status record
    await sequelize.models.OrderStatus.create({
      orderId: order.id,
      status: order.status,
      notes: 'Order created',
      changedBy: order.userId
    });

    // Send order confirmation notification
    await sequelize.models.Notification.create({
      userId: order.userId,
      vendorId: order.vendorId,
      orderId: order.id,
      type: 'order_created',
      title: 'Order Confirmed',
      message: `Your order #${order.orderNumber} has been confirmed and is being processed.`,
      data: {
        orderId: order.id,
        orderNumber: order.orderNumber,
        totalAmount: order.totalAmount
      }
    });
  });

  Order.afterUpdate(async (order) => {
    if (order.changed('paymentStatus') && order.paymentStatus === 'paid') {
      order.paidAt = new Date();
      await order.save({ fields: ['paidAt'] });

      // Send payment confirmation notification
      await sequelize.models.Notification.create({
        userId: order.userId,
        vendorId: order.vendorId,
        orderId: order.id,
        type: 'payment_confirmed',
        title: 'Payment Confirmed',
        message: `Payment for order #${order.orderNumber} has been confirmed.`,
        data: {
          orderId: order.id,
          orderNumber: order.orderNumber,
          amount: order.totalAmount
        }
      });
    }
  });

  return Order;
};

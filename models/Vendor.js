'use strict';
const { Model, Op } = require('sequelize');
const { v4: uuidv4 } = require('uuid');
const slugify = require('slugify');

module.exports = (sequelize, DataTypes) => {
  class Vendor extends Model {
    /**
     * Helper method for defining associations.
     */
    static associate(models) {
      // Define associations here
      Vendor.belongsTo(models.User, {
        foreignKey: 'userId',
        as: 'owner',
        onDelete: 'CASCADE'
      });

      Vendor.hasMany(models.Product, {
        foreignKey: 'vendorId',
        as: 'products',
        onDelete: 'CASCADE',
        hooks: true
      });

      Vendor.hasMany(models.Order, {
        foreignKey: 'vendorId',
        as: 'orders',
        onDelete: 'CASCADE',
        hooks: true
      });

      Vendor.hasMany(models.VendorPayout, {
        foreignKey: 'vendorId',
        as: 'payouts',
        onDelete: 'CASCADE',
        hooks: true
      });

      Vendor.hasMany(models.VendorCommission, {
        foreignKey: 'vendorId',
        as: 'commissions',
        onDelete: 'CASCADE',
        hooks: true
      });

      Vendor.hasMany(models.VendorReview, {
        foreignKey: 'vendorId',
        as: 'reviews',
        onDelete: 'CASCADE',
        hooks: true
      });

      Vendor.hasMany(models.VendorBankAccount, {
        foreignKey: 'vendorId',
        as: 'bankAccounts',
        onDelete: 'CASCADE',
        hooks: true
      });

      Vendor.hasMany(models.VendorDocument, {
        foreignKey: 'vendorId',
        as: 'documents',
        onDelete: 'CASCADE',
        hooks: true
      });

      Vendor.hasMany(models.VendorNotification, {
        foreignKey: 'vendorId',
        as: 'notifications',
        onDelete: 'CASCADE',
        hooks: true
      });

      Vendor.hasMany(models.VendorAnalytics, {
        foreignKey: 'vendorId',
        as: 'analytics',
        onDelete: 'CASCADE',
        hooks: true
      });

      Vendor.hasMany(models.VendorPromotion, {
        foreignKey: 'vendorId',
        as: 'promotions',
        onDelete: 'CASCADE',
        hooks: true
      });

      Vendor.hasMany(models.VendorReturn, {
        foreignKey: 'vendorId',
        as: 'returns',
        onDelete: 'CASCADE',
        hooks: true
      });

      Vendor.hasMany(models.VendorDispute, {
        foreignKey: 'vendorId',
        as: 'disputes',
        onDelete: 'CASCADE',
        hooks: true
      });

      Vendor.hasMany(models.VendorMessage, {
        foreignKey: 'vendorId',
        as: 'messages',
        onDelete: 'CASCADE',
        hooks: true
      });

      // Business information associations
      Vendor.belongsTo(models.Country, {
        foreignKey: 'countryId',
        as: 'country',
        onDelete: 'SET NULL'
      });

      Vendor.belongsTo(models.State, {
        foreignKey: 'stateId',
        as: 'state',
        onDelete: 'SET NULL'
      });

      Vendor.belongsTo(models.City, {
        foreignKey: 'cityId',
        as: 'city',
        onDelete: 'SET NULL'
      });

      // Business category associations
      Vendor.belongsToMany(models.BusinessCategory, {
        through: models.VendorBusinessCategory,
        foreignKey: 'vendorId',
        otherKey: 'businessCategoryId',
        as: 'businessCategories'
      });
    }

    /**
     * Instance methods
     */

    // Generate store slug
    generateStoreSlug() {
      return slugify(this.storeName, {
        lower: true,
        strict: true,
        remove: /[*+~.()'"!:@]/g
      });
    }

    // Get vendor rating
    getAverageRating() {
      if (!this.reviews || this.reviews.length === 0) return 0;

      const totalRating = this.reviews.reduce((sum, review) => sum + review.rating, 0);
      return Math.round((totalRating / this.reviews.length) * 10) / 10;
    }

    // Get total sales
    getTotalSales() {
      return this.orders?.reduce((sum, order) => sum + order.totalAmount, 0) || 0;
    }

    // Get total orders
    getTotalOrders() {
      return this.orders?.length || 0;
    }

    // Get total products
    getTotalProducts() {
      return this.products?.length || 0;
    }

    // Get active products count
    getActiveProductsCount() {
      return this.products?.filter(product => product.isActive).length || 0;
    }

    // Get pending orders count
    getPendingOrdersCount() {
      return this.orders?.filter(order =>
        ['pending', 'processing', 'confirmed'].includes(order.status)
      ).length || 0;
    }

    // Get completed orders count
    getCompletedOrdersCount() {
      return this.orders?.filter(order =>
        ['completed', 'delivered'].includes(order.status)
      ).length || 0;
    }

    // Get pending payouts
    getPendingPayouts() {
      return this.payouts?.filter(payout => payout.status === 'pending').length || 0;
    }

    // Get total earnings
    getTotalEarnings() {
      return this.commissions?.reduce((sum, commission) =>
        sum + commission.amount, 0) || 0;
    }

    // Get available balance
    getAvailableBalance() {
      const totalEarnings = this.getTotalEarnings();
      const totalPaid = this.payouts?.reduce((sum, payout) =>
        sum + (payout.status === 'completed' ? payout.amount : 0), 0) || 0;

      return Math.max(0, totalEarnings - totalPaid);
    }

    // Check if vendor is verified
    isVerified() {
      return this.isVerified && this.verificationStatus === 'approved';
    }

    // Check if vendor is active
    isActive() {
      return this.isActive && this.status === 'active';
    }

    // Check if vendor can sell
    canSell() {
      return this.isActive() && this.isVerified();
    }

    // Get vendor status
    getStatus() {
      if (!this.isActive) return 'inactive';
      if (!this.isVerified) return 'unverified';
      return this.status || 'active';
    }

    // Get business information
    getBusinessInfo() {
      return {
        storeName: this.storeName,
        businessName: this.businessName,
        businessType: this.businessType,
        businessRegistrationNumber: this.businessRegistrationNumber,
        taxId: this.taxId,
        address: this.address,
        country: this.country?.name,
        state: this.state?.name,
        city: this.city?.name,
        postalCode: this.postalCode,
        phone: this.phone,
        email: this.email,
        website: this.website
      };
    }

    // Get store statistics
    async getStoreStats(timeframe = '30d') {
      const now = new Date();
      const startDate = new Date();

      switch (timeframe) {
        case '7d':
          startDate.setDate(now.getDate() - 7);
          break;
        case '30d':
          startDate.setDate(now.getDate() - 30);
          break;
        case '90d':
          startDate.setDate(now.getDate() - 90);
          break;
        default:
          startDate.setDate(now.getDate() - 30);
      }

      const orders = await sequelize.models.Order.findAll({
        where: {
          vendorId: this.id,
          createdAt: { [Op.gte]: startDate }
        },
        include: [{
          model: sequelize.models.OrderItem,
          include: [sequelize.models.Product]
        }]
      });

      const totalRevenue = orders.reduce((sum, order) => sum + order.totalAmount, 0);
      const totalOrders = orders.length;
      const completedOrders = orders.filter(order =>
        ['completed', 'delivered'].includes(order.status)
      ).length;

      const productsSold = orders.reduce((sum, order) =>
        sum + order.OrderItems?.reduce((itemSum, item) => itemSum + item.quantity, 0) || 0, 0
      );

      const averageOrderValue = totalOrders > 0 ? totalRevenue / totalOrders : 0;
      const conversionRate = totalOrders > 0 ? (completedOrders / totalOrders) * 100 : 0;

      return {
        totalRevenue,
        totalOrders,
        completedOrders,
        productsSold,
        averageOrderValue,
        conversionRate,
        timeframe
      };
    }

    // Get top selling products
    async getTopSellingProducts(limit = 5) {
      const productSales = await sequelize.models.OrderItem.findAll({
        include: [{
          model: sequelize.models.Order,
          where: { vendorId: this.id },
          attributes: []
        }, {
          model: sequelize.models.Product,
          where: { vendorId: this.id },
          attributes: ['id', 'name', 'price']
        }],
        attributes: [
          'productId',
          [sequelize.fn('SUM', sequelize.col('quantity')), 'totalQuantity'],
          [sequelize.fn('SUM', sequelize.col('totalPrice')), 'totalRevenue']
        ],
        group: ['productId'],
        order: [[sequelize.fn('SUM', sequelize.col('quantity')), 'DESC']],
        limit,
        raw: true
      });

      return productSales.map(sale => ({
        productId: sale.productId,
        productName: sale['Product.name'],
        totalQuantity: parseInt(sale.totalQuantity),
        totalRevenue: parseFloat(sale.totalRevenue),
        averagePrice: parseFloat(sale.totalRevenue) / parseInt(sale.totalQuantity)
      }));
    }

    // Get recent orders
    async getRecentOrders(limit = 10) {
      return await sequelize.models.Order.findAll({
        where: { vendorId: this.id },
        limit,
        order: [['createdAt', 'DESC']],
        include: [{
          model: sequelize.models.OrderItem,
          include: [sequelize.models.Product]
        }, {
          model: sequelize.models.User,
          attributes: ['id', 'firstName', 'lastName', 'email']
        }]
      });
    }

    // Get pending payouts
    async getPendingPayouts() {
      return await sequelize.models.VendorPayout.findAll({
        where: {
          vendorId: this.id,
          status: 'pending'
        },
        order: [['createdAt', 'ASC']]
      });
    }

    // Calculate commission for order
    calculateCommission(orderAmount, commissionRate = this.commissionRate) {
      return orderAmount * (commissionRate / 100);
    }

    // Process payout request
    async requestPayout(amount, payoutMethodId) {
      const availableBalance = this.getAvailableBalance();

      if (amount > availableBalance) {
        throw new Error('Insufficient balance for payout request');
      }

      if (amount < this.minPayoutAmount) {
        throw new Error(`Minimum payout amount is ${this.minPayoutAmount}`);
      }

      const payout = await sequelize.models.VendorPayout.create({
        vendorId: this.id,
        amount,
        payoutMethodId,
        status: 'pending',
        requestedAt: new Date(),
        processedAt: null
      });

      // Update vendor balance
      this.totalPendingPayouts += amount;
      await this.save({ fields: ['totalPendingPayouts'] });

      return payout;
    }

    // Update vendor rating
    async updateRating() {
      const reviews = await sequelize.models.VendorReview.findAll({
        where: { vendorId: this.id }
      });

      if (reviews.length === 0) return;

      const averageRating = reviews.reduce((sum, review) => sum + review.rating, 0) / reviews.length;
      const totalReviews = reviews.length;

      this.rating = Math.round(averageRating * 10) / 10;
      this.reviewCount = totalReviews;

      await this.save({ fields: ['rating', 'reviewCount'] });
    }

    // Get dashboard data
    async getDashboardData() {
      const stats = await this.getStoreStats();
      const topProducts = await this.getTopSellingProducts();
      const recentOrders = await this.getRecentOrders(5);
      const pendingPayouts = await this.getPendingPayouts();

      return {
        stats,
        topProducts,
        recentOrders,
        pendingPayouts,
        balance: this.getAvailableBalance(),
        rating: this.rating,
        reviewCount: this.reviewCount,
        productCount: this.getActiveProductsCount(),
        orderCount: this.getPendingOrdersCount()
      };
    }

    // Check if vendor can accept orders
    canAcceptOrders() {
      return this.isActive() && this.canSell() && this.acceptingOrders;
    }

    // Update order status
    async updateOrderStatus(orderId, status, notes = null) {
      const order = await sequelize.models.Order.findOne({
        where: { id: orderId, vendorId: this.id }
      });

      if (!order) {
        throw new Error('Order not found');
      }

      const oldStatus = order.status;
      order.status = status;
      order.vendorNotes = notes;

      if (status === 'shipped') {
        order.shippedAt = new Date();
      } else if (status === 'delivered') {
        order.deliveredAt = new Date();
      }

      await order.save();

      // Create order status update notification
      await sequelize.models.Notification.create({
        userId: order.userId,
        type: 'order_status_updated',
        title: 'Order Status Updated',
        message: `Your order #${order.id} status has been updated to ${status}`,
        data: {
          orderId: order.id,
          oldStatus,
          newStatus: status,
          notes
        }
      });

      return order;
    }

    // Get vendor earnings by period
    async getEarningsByPeriod(startDate, endDate) {
      const earnings = await sequelize.models.VendorCommission.findAll({
        where: {
          vendorId: this.id,
          createdAt: {
            [Op.between]: [startDate, endDate]
          }
        },
        attributes: [
          [sequelize.fn('DATE', sequelize.col('createdAt')), 'date'],
          [sequelize.fn('SUM', sequelize.col('amount')), 'totalEarnings']
        ],
        group: [sequelize.fn('DATE', sequelize.col('createdAt'))],
        order: [[sequelize.fn('DATE', sequelize.col('createdAt')), 'ASC']],
        raw: true
      });

      return earnings.map(earning => ({
        date: earning.date,
        totalEarnings: parseFloat(earning.totalEarnings)
      }));
    }

    // Format vendor data for API response
    toJSON() {
      const values = super.toJSON();

      // Add computed fields
      values.storeSlug = this.generateStoreSlug();
      values.averageRating = this.getAverageRating();
      values.totalSales = this.getTotalSales();
      values.totalOrders = this.getTotalOrders();
      values.totalProducts = this.getTotalProducts();
      values.activeProductsCount = this.getActiveProductsCount();
      values.pendingOrdersCount = this.getPendingOrdersCount();
      values.completedOrdersCount = this.getCompletedOrdersCount();
      values.totalEarnings = this.getTotalEarnings();
      values.availableBalance = this.getAvailableBalance();
      values.isVerified = this.isVerified();
      values.isActive = this.isActive();
      values.canSell = this.canSell();
      values.canAcceptOrders = this.canAcceptOrders();
      values.status = this.getStatus();
      values.businessInfo = this.getBusinessInfo();

      // Remove sensitive information
      delete values.bankAccountNumber;
      delete values.bankRoutingNumber;
      delete values.taxDocument;

      return values;
    }
  }

  Vendor.init({
    id: {
      type: DataTypes.UUID,
      defaultValue: uuidv4,
      primaryKey: true,
      allowNull: false
    },
    userId: {
      type: DataTypes.UUID,
      allowNull: false,
      unique: {
        msg: 'User can only have one vendor profile'
      },
      references: {
        model: 'Users',
        key: 'id'
      }
    },
    storeName: {
      type: DataTypes.STRING,
      allowNull: false,
      unique: {
        msg: 'Store name already exists'
      },
      validate: {
        notEmpty: {
          msg: 'Store name is required'
        },
        len: {
          args: [3, 100],
          msg: 'Store name must be between 3 and 100 characters'
        }
      }
    },
    storeSlug: {
      type: DataTypes.STRING,
      allowNull: true,
      unique: {
        msg: 'Store slug already exists'
      }
    },
    storeDescription: {
      type: DataTypes.TEXT,
      allowNull: true,
      validate: {
        len: {
          args: [0, 1000],
          msg: 'Store description must be 1000 characters or less'
        }
      }
    },
    storeLogo: {
      type: DataTypes.STRING,
      allowNull: true,
      validate: {
        isUrl: {
          msg: 'Please provide a valid logo URL'
        }
      }
    },
    storeBanner: {
      type: DataTypes.STRING,
      allowNull: true,
      validate: {
        isUrl: {
          msg: 'Please provide a valid banner URL'
        }
      }
    },
    businessName: {
      type: DataTypes.STRING,
      allowNull: true,
      validate: {
        len: {
          args: [2, 100],
          msg: 'Business name must be between 2 and 100 characters'
        }
      }
    },
    businessType: {
      type: DataTypes.ENUM(
        'individual',
        'partnership',
        'llc',
        'corporation',
        'nonprofit',
        'other'
      ),
      allowNull: true
    },
    businessRegistrationNumber: {
      type: DataTypes.STRING,
      allowNull: true,
      validate: {
        len: {
          args: [5, 50],
          msg: 'Business registration number must be between 5 and 50 characters'
        }
      }
    },
    taxId: {
      type: DataTypes.STRING,
      allowNull: true,
      validate: {
        len: {
          args: [5, 20],
          msg: 'Tax ID must be between 5 and 20 characters'
        }
      }
    },
    address: {
      type: DataTypes.TEXT,
      allowNull: true,
      validate: {
        len: {
          args: [10, 500],
          msg: 'Address must be between 10 and 500 characters'
        }
      }
    },
    countryId: {
      type: DataTypes.UUID,
      allowNull: true,
      references: {
        model: 'Countries',
        key: 'id'
      }
    },
    stateId: {
      type: DataTypes.UUID,
      allowNull: true,
      references: {
        model: 'States',
        key: 'id'
      }
    },
    cityId: {
      type: DataTypes.UUID,
      allowNull: true,
      references: {
        model: 'Cities',
        key: 'id'
      }
    },
    postalCode: {
      type: DataTypes.STRING,
      allowNull: true,
      validate: {
        len: {
          args: [3, 20],
          msg: 'Postal code must be between 3 and 20 characters'
        }
      }
    },
    phone: {
      type: DataTypes.STRING,
      allowNull: true,
      validate: {
        is: {
          args: /^\+?[\d\s\-\(\)]+$/,
          msg: 'Please provide a valid phone number'
        }
      }
    },
    email: {
      type: DataTypes.STRING,
      allowNull: true,
      validate: {
        isEmail: {
          msg: 'Please provide a valid email address'
        }
      }
    },
    website: {
      type: DataTypes.STRING,
      allowNull: true,
      validate: {
        isUrl: {
          msg: 'Please provide a valid website URL'
        }
      }
    },
    commissionRate: {
      type: DataTypes.DECIMAL(5, 2),
      defaultValue: 10.00,
      allowNull: false,
      validate: {
        min: {
          args: 0,
          msg: 'Commission rate cannot be negative'
        },
        max: {
          args: 50,
          msg: 'Commission rate cannot exceed 50%'
        }
      }
    },
    minPayoutAmount: {
      type: DataTypes.DECIMAL(10, 2),
      defaultValue: 50.00,
      allowNull: false,
      validate: {
        min: {
          args: 10,
          msg: 'Minimum payout amount must be at least $10'
        }
      }
    },
    acceptingOrders: {
      type: DataTypes.BOOLEAN,
      defaultValue: true,
      allowNull: false
    },
    isVerified: {
      type: DataTypes.BOOLEAN,
      defaultValue: false,
      allowNull: false
    },
    verificationStatus: {
      type: DataTypes.ENUM('pending', 'approved', 'rejected', 'requires_documents'),
      defaultValue: 'pending',
      allowNull: false
    },
    isActive: {
      type: DataTypes.BOOLEAN,
      defaultValue: true,
      allowNull: false
    },
    status: {
      type: DataTypes.ENUM('active', 'inactive', 'suspended', 'banned'),
      defaultValue: 'active',
      allowNull: false
    },
    rating: {
      type: DataTypes.DECIMAL(3, 2),
      defaultValue: 0,
      allowNull: false,
      validate: {
        min: {
          args: 0,
          msg: 'Rating cannot be negative'
        },
        max: {
          args: 5,
          msg: 'Rating cannot exceed 5'
        }
      }
    },
    reviewCount: {
      type: DataTypes.INTEGER,
      defaultValue: 0,
      allowNull: false,
      validate: {
        min: {
          args: 0,
          msg: 'Review count cannot be negative'
        }
      }
    },
    totalEarnings: {
      type: DataTypes.DECIMAL(15, 2),
      defaultValue: 0,
      allowNull: false
    },
    totalPaid: {
      type: DataTypes.DECIMAL(15, 2),
      defaultValue: 0,
      allowNull: false
    },
    totalPendingPayouts: {
      type: DataTypes.DECIMAL(15, 2),
      defaultValue: 0,
      allowNull: false
    },
    bankAccountNumber: {
      type: DataTypes.STRING,
      allowNull: true
    },
    bankRoutingNumber: {
      type: DataTypes.STRING,
      allowNull: true
    },
    bankName: {
      type: DataTypes.STRING,
      allowNull: true
    },
    accountHolderName: {
      type: DataTypes.STRING,
      allowNull: true
    },
    taxDocument: {
      type: DataTypes.STRING,
      allowNull: true
    },
    verificationDocuments: {
      type: DataTypes.JSON,
      defaultValue: [],
      allowNull: false
    },
    businessHours: {
      type: DataTypes.JSON,
      defaultValue: {
        monday: { open: '09:00', close: '17:00', closed: false },
        tuesday: { open: '09:00', close: '17:00', closed: false },
        wednesday: { open: '09:00', close: '17:00', closed: false },
        thursday: { open: '09:00', close: '17:00', closed: false },
        friday: { open: '09:00', close: '17:00', closed: false },
        saturday: { open: '09:00', close: '17:00', closed: false },
        sunday: { open: '09:00', close: '17:00', closed: true }
      },
      allowNull: false
    },
    shippingPolicies: {
      type: DataTypes.JSON,
      defaultValue: {
        freeShippingThreshold: 100,
        standardShipping: { price: 10, days: '3-5' },
        expressShipping: { price: 25, days: '1-2' },
        internationalShipping: true
      },
      allowNull: false
    },
    returnPolicies: {
      type: DataTypes.JSON,
      defaultValue: {
        returnWindow: 30,
        returnShippingPaidBy: 'customer',
        conditions: 'Items must be unused and in original packaging'
      },
      allowNull: false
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
    modelName: 'Vendor',
    tableName: 'Vendors',
    timestamps: true,
    paranoid: true,
    indexes: [
      {
        unique: true,
        fields: ['userId']
      },
      {
        unique: true,
        fields: ['storeName']
      },
      {
        unique: true,
        fields: ['storeSlug']
      },
      {
        fields: ['isVerified']
      },
      {
        fields: ['isActive']
      },
      {
        fields: ['status']
      },
      {
        fields: ['rating']
      },
      {
        fields: ['totalEarnings']
      },
      {
        fields: ['createdAt']
      },
      {
        fields: ['countryId']
      },
      {
        fields: ['stateId']
      },
      {
        fields: ['cityId']
      }
    ]
  });

  // Hooks
  Vendor.beforeCreate(async (vendor) => {
    // Generate store slug
    vendor.storeSlug = vendor.generateStoreSlug();

    // Set default business type if not provided
    if (!vendor.businessType) {
      vendor.businessType = 'individual';
    }
  });

  Vendor.beforeUpdate(async (vendor) => {
    if (vendor.changed('storeName') && !vendor.changed('storeSlug')) {
      vendor.storeSlug = vendor.generateStoreSlug();
    }
  });

  Vendor.afterCreate(async (vendor) => {
    // Update user role to vendor
    await sequelize.models.User.update(
      { role: 'vendor' },
      { where: { id: vendor.userId } }
    );
  });

  Vendor.afterUpdate(async (vendor) => {
    if (vendor.changed('isVerified') && vendor.isVerified) {
      // Send verification success notification
      await sequelize.models.Notification.create({
        userId: vendor.userId,
        type: 'vendor_verified',
        title: 'Vendor Account Verified',
        message: 'Congratulations! Your vendor account has been verified and you can now start selling.',
        data: { vendorId: vendor.id }
      });
    }
  });

  return Vendor;
};

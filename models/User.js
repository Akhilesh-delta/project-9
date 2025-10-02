'use strict';
const { Model } = require('sequelize');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { v4: uuidv4 } = require('uuid');

module.exports = (sequelize, DataTypes) => {
  class User extends Model {
    /**
     * Helper method for defining associations.
     * This method is not a part of Sequelize lifecycle.
     * The `models/index` file will call this method automatically.
     */
    static associate(models) {
      // Define associations here
      User.hasMany(models.Order, {
        foreignKey: 'userId',
        as: 'orders',
        onDelete: 'CASCADE',
        hooks: true
      });

      User.hasOne(models.Cart, {
        foreignKey: 'userId',
        as: 'cart',
        onDelete: 'CASCADE',
        hooks: true
      });

      User.hasMany(models.Review, {
        foreignKey: 'userId',
        as: 'reviews',
        onDelete: 'CASCADE',
        hooks: true
      });

      User.hasOne(models.Vendor, {
        foreignKey: 'userId',
        as: 'vendorProfile',
        onDelete: 'CASCADE',
        hooks: true
      });

      User.hasMany(models.Wishlist, {
        foreignKey: 'userId',
        as: 'wishlist',
        onDelete: 'CASCADE',
        hooks: true
      });

      User.hasMany(models.Address, {
        foreignKey: 'userId',
        as: 'addresses',
        onDelete: 'CASCADE',
        hooks: true
      });

      User.hasMany(models.PaymentMethod, {
        foreignKey: 'userId',
        as: 'paymentMethods',
        onDelete: 'CASCADE',
        hooks: true
      });

      User.hasMany(models.Notification, {
        foreignKey: 'userId',
        as: 'notifications',
        onDelete: 'CASCADE',
        hooks: true
      });

      User.belongsToMany(models.Product, {
        through: models.Wishlist,
        foreignKey: 'userId',
        otherKey: 'productId',
        as: 'wishlistedProducts'
      });

      User.belongsToMany(models.Product, {
        through: models.OrderItem,
        foreignKey: 'userId',
        otherKey: 'productId',
        as: 'purchasedProducts'
      });

      // Social login associations
      User.hasMany(models.SocialAccount, {
        foreignKey: 'userId',
        as: 'socialAccounts',
        onDelete: 'CASCADE',
        hooks: true
      });

      // Admin associations
      User.hasMany(models.AdminLog, {
        foreignKey: 'userId',
        as: 'adminLogs',
        onDelete: 'CASCADE',
        hooks: true
      });

      User.hasMany(models.AdminLog, {
        foreignKey: 'adminId',
        as: 'adminActions',
        onDelete: 'CASCADE',
        hooks: true
      });
    }

    /**
     * Instance methods
     */

    // Generate JWT token
    generateAuthToken() {
      return jwt.sign(
        {
          id: this.id,
          email: this.email,
          role: this.role,
          isVerified: this.isVerified,
          isActive: this.isActive
        },
        process.env.JWT_SECRET,
        { expiresIn: process.env.JWT_EXPIRE || '7d' }
      );
    }

    // Generate refresh token
    generateRefreshToken() {
      return jwt.sign(
        { id: this.id },
        process.env.JWT_REFRESH_SECRET,
        { expiresIn: process.env.JWT_REFRESH_EXPIRE || '30d' }
      );
    }

    // Hash password before save
    async hashPassword(password) {
      const salt = await bcrypt.genSalt(parseInt(process.env.BCRYPT_ROUNDS) || 12);
      return await bcrypt.hash(password, salt);
    }

    // Compare password
    async comparePassword(candidatePassword) {
      return await bcrypt.compare(candidatePassword, this.password);
    }

    // Generate password reset token
    generatePasswordResetToken() {
      const resetToken = crypto.randomBytes(32).toString('hex');
      this.passwordResetToken = crypto
        .createHash('sha256')
        .update(resetToken)
        .digest('hex');
      this.passwordResetExpires = Date.now() + 10 * 60 * 1000; // 10 minutes
      return resetToken;
    }

    // Generate email verification token
    generateEmailVerificationToken() {
      const verificationToken = crypto.randomBytes(32).toString('hex');
      this.emailVerificationToken = crypto
        .createHash('sha256')
        .update(verificationToken)
        .digest('hex');
      this.emailVerificationExpires = Date.now() + 24 * 60 * 60 * 1000; // 24 hours
      return verificationToken;
    }

    // Check if password was changed after token was issued
    changedPasswordAfter(JWTTimestamp) {
      if (this.passwordChangedAt) {
        const changedTimestamp = parseInt(this.passwordChangedAt.getTime() / 1000, 10);
        return JWTTimestamp < changedTimestamp;
      }
      return false;
    }

    // Get user's full profile with populated associations
    async getFullProfile() {
      const profile = {
        ...this.toJSON(),
        stats: await this.getUserStats(),
        preferences: await this.getUserPreferences(),
        recentActivity: await this.getRecentActivity(),
        recommendations: await this.getRecommendations()
      };

      // Remove sensitive information
      delete profile.password;
      delete profile.passwordResetToken;
      delete profile.passwordResetExpires;
      delete profile.emailVerificationToken;
      delete profile.emailVerificationExpires;

      return profile;
    }

    // Get user statistics
    async getUserStats() {
      const stats = await sequelize.models.Order.findAll({
        where: { userId: this.id },
        attributes: [
          [sequelize.fn('COUNT', sequelize.col('id')), 'totalOrders'],
          [sequelize.fn('SUM', sequelize.col('totalAmount')), 'totalSpent'],
          [sequelize.fn('AVG', sequelize.col('totalAmount')), 'averageOrderValue']
        ],
        raw: true
      });

      const reviewCount = await sequelize.models.Review.count({
        where: { userId: this.id }
      });

      const wishlistCount = await sequelize.models.Wishlist.count({
        where: { userId: this.id }
      });

      return {
        totalOrders: parseInt(stats[0]?.totalOrders || 0),
        totalSpent: parseFloat(stats[0]?.totalSpent || 0),
        averageOrderValue: parseFloat(stats[0]?.averageOrderValue || 0),
        reviewCount,
        wishlistCount,
        memberSince: this.createdAt,
        lastActive: this.updatedAt
      };
    }

    // Get user preferences
    async getUserPreferences() {
      const preferences = await sequelize.models.UserPreference.findOne({
        where: { userId: this.id }
      });

      return preferences || {
        emailNotifications: true,
        smsNotifications: false,
        pushNotifications: true,
        marketingEmails: false,
        language: 'en',
        currency: 'USD',
        timezone: 'UTC',
        theme: 'light'
      };
    }

    // Get recent activity
    async getRecentActivity(limit = 10) {
      const activities = [];

      // Recent orders
      const recentOrders = await sequelize.models.Order.findAll({
        where: { userId: this.id },
        limit: 3,
        order: [['createdAt', 'DESC']],
        include: [{
          model: sequelize.models.OrderItem,
          include: [sequelize.models.Product]
        }]
      });

      activities.push(...recentOrders.map(order => ({
        type: 'order',
        title: 'New Order Placed',
        description: `Order #${order.id} - $${order.totalAmount}`,
        timestamp: order.createdAt,
        data: order
      })));

      // Recent reviews
      const recentReviews = await sequelize.models.Review.findAll({
        where: { userId: this.id },
        limit: 3,
        order: [['createdAt', 'DESC']]
      });

      activities.push(...recentReviews.map(review => ({
        type: 'review',
        title: 'Review Added',
        description: `Reviewed ${review.product?.name || 'Product'}`,
        timestamp: review.createdAt,
        data: review
      })));

      // Recent wishlist additions
      const recentWishlist = await sequelize.models.Wishlist.findAll({
        where: { userId: this.id },
        limit: 3,
        order: [['createdAt', 'DESC']],
        include: [sequelize.models.Product]
      });

      activities.push(...recentWishlist.map(item => ({
        type: 'wishlist',
        title: 'Added to Wishlist',
        description: `Added ${item.Product?.name || 'Product'} to wishlist`,
        timestamp: item.createdAt,
        data: item
      })));

      return activities
        .sort((a, b) => b.timestamp - a.timestamp)
        .slice(0, limit);
    }

    // Get personalized recommendations
    async getRecommendations(limit = 5) {
      // This would typically use a recommendation engine
      // For now, return popular products in user's preferred categories
      const userOrders = await sequelize.models.Order.findAll({
        where: { userId: this.id },
        include: [{
          model: sequelize.models.OrderItem,
          include: [sequelize.models.Product]
        }]
      });

      const categories = [...new Set(
        userOrders.flatMap(order =>
          order.OrderItems?.map(item => item.Product?.categoryId).filter(Boolean) || []
        )
      )];

      if (categories.length === 0) {
        // Return popular products if no category data
        return await sequelize.models.Product.findAll({
          where: { isActive: true, stockQuantity: { [sequelize.Op.gt]: 0 } },
          limit,
          order: [['popularityScore', 'DESC']],
          include: [sequelize.models.Category]
        });
      }

      return await sequelize.models.Product.findAll({
        where: {
          categoryId: { [sequelize.Op.in]: categories },
          isActive: true,
          stockQuantity: { [sequelize.Op.gt]: 0 },
          id: { [sequelize.Op.ne]: this.id }
        },
        limit,
        order: [['popularityScore', 'DESC']],
        include: [sequelize.models.Category]
      });
    }

    // Update user activity
    async updateActivity() {
      this.lastActiveAt = new Date();
      await this.save({ fields: ['lastActiveAt'] });
    }

    // Check if user can perform action
    canPerformAction(action) {
      const rolePermissions = {
        customer: ['browse_products', 'place_orders', 'write_reviews', 'manage_profile'],
        vendor: ['manage_products', 'manage_orders', 'view_analytics', 'manage_profile', 'manage_store'],
        admin: ['manage_users', 'manage_products', 'manage_orders', 'manage_vendors', 'view_analytics', 'system_settings']
      };

      return rolePermissions[this.role]?.includes(action) || false;
    }

    // Get user's role display name
    getRoleDisplayName() {
      const roleNames = {
        customer: 'Customer',
        vendor: 'Vendor',
        admin: 'Administrator'
      };
      return roleNames[this.role] || 'Unknown';
    }

    // Check if user is verified
    isVerifiedUser() {
      return this.isVerified && this.isActive;
    }

    // Get user's display name
    getDisplayName() {
      return this.firstName && this.lastName
        ? `${this.firstName} ${this.lastName}`
        : this.email;
    }

    // Format user data for API response
    toJSON() {
      const values = super.toJSON();

      // Remove sensitive fields
      delete values.password;
      delete values.passwordResetToken;
      delete values.passwordResetExpires;
      delete values.emailVerificationToken;
      delete values.emailVerificationExpires;

      // Add computed fields
      values.displayName = this.getDisplayName();
      values.roleDisplayName = this.getRoleDisplayName();
      values.isVerifiedUser = this.isVerifiedUser();
      values.canBrowseProducts = this.canPerformAction('browse_products');
      values.canPlaceOrders = this.canPerformAction('place_orders');
      values.canManageProducts = this.canPerformAction('manage_products');

      return values;
    }
  }

  User.init({
    id: {
      type: DataTypes.UUID,
      defaultValue: uuidv4,
      primaryKey: true,
      allowNull: false
    },
    email: {
      type: DataTypes.STRING,
      allowNull: false,
      unique: {
        msg: 'Email address already exists'
      },
      validate: {
        isEmail: {
          msg: 'Please provide a valid email address'
        },
        notEmpty: {
          msg: 'Email address is required'
        }
      }
    },
    password: {
      type: DataTypes.STRING,
      allowNull: false,
      validate: {
        len: {
          args: [8, 128],
          msg: 'Password must be between 8 and 128 characters'
        }
      }
    },
    firstName: {
      type: DataTypes.STRING,
      allowNull: true,
      validate: {
        len: {
          args: [2, 50],
          msg: 'First name must be between 2 and 50 characters'
        }
      }
    },
    lastName: {
      type: DataTypes.STRING,
      allowNull: true,
      validate: {
        len: {
          args: [2, 50],
          msg: 'Last name must be between 2 and 50 characters'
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
    dateOfBirth: {
      type: DataTypes.DATEONLY,
      allowNull: true,
      validate: {
        isDate: {
          msg: 'Please provide a valid date of birth'
        },
        isBefore: {
          args: new Date().toISOString().split('T')[0],
          msg: 'Date of birth cannot be in the future'
        }
      }
    },
    gender: {
      type: DataTypes.ENUM('male', 'female', 'other', 'prefer_not_to_say'),
      allowNull: true
    },
    avatar: {
      type: DataTypes.STRING,
      allowNull: true,
      validate: {
        isUrl: {
          msg: 'Please provide a valid avatar URL'
        }
      }
    },
    role: {
      type: DataTypes.ENUM('customer', 'vendor', 'admin'),
      defaultValue: 'customer',
      allowNull: false
    },
    isVerified: {
      type: DataTypes.BOOLEAN,
      defaultValue: false,
      allowNull: false
    },
    isActive: {
      type: DataTypes.BOOLEAN,
      defaultValue: true,
      allowNull: false
    },
    emailVerifiedAt: {
      type: DataTypes.DATE,
      allowNull: true
    },
    phoneVerifiedAt: {
      type: DataTypes.DATE,
      allowNull: true
    },
    lastLoginAt: {
      type: DataTypes.DATE,
      allowNull: true
    },
    lastActiveAt: {
      type: DataTypes.DATE,
      allowNull: true
    },
    passwordChangedAt: {
      type: DataTypes.DATE,
      allowNull: true
    },
    emailVerificationToken: {
      type: DataTypes.STRING,
      allowNull: true
    },
    emailVerificationExpires: {
      type: DataTypes.DATE,
      allowNull: true
    },
    passwordResetToken: {
      type: DataTypes.STRING,
      allowNull: true
    },
    passwordResetExpires: {
      type: DataTypes.DATE,
      allowNull: true
    },
    twoFactorEnabled: {
      type: DataTypes.BOOLEAN,
      defaultValue: false,
      allowNull: false
    },
    twoFactorSecret: {
      type: DataTypes.STRING,
      allowNull: true
    },
    loginAttempts: {
      type: DataTypes.INTEGER,
      defaultValue: 0,
      allowNull: false
    },
    lockedUntil: {
      type: DataTypes.DATE,
      allowNull: true
    },
    referralCode: {
      type: DataTypes.STRING,
      unique: true,
      allowNull: true
    },
    referredBy: {
      type: DataTypes.UUID,
      allowNull: true,
      references: {
        model: 'Users',
        key: 'id'
      }
    },
    preferences: {
      type: DataTypes.JSON,
      defaultValue: {
        emailNotifications: true,
        smsNotifications: false,
        pushNotifications: true,
        marketingEmails: false,
        language: 'en',
        currency: 'USD',
        timezone: 'UTC',
        theme: 'light'
      },
      allowNull: false
    },
    metadata: {
      type: DataTypes.JSON,
      defaultValue: {},
      allowNull: false
    },
    deletedAt: {
      type: DataTypes.DATE,
      allowNull: true
    }
  }, {
    sequelize,
    modelName: 'User',
    tableName: 'Users',
    timestamps: true,
    paranoid: true,
    indexes: [
      {
        unique: true,
        fields: ['email']
      },
      {
        unique: true,
        fields: ['referralCode']
      },
      {
        fields: ['role']
      },
      {
        fields: ['isVerified']
      },
      {
        fields: ['isActive']
      },
      {
        fields: ['lastLoginAt']
      },
      {
        fields: ['createdAt']
      }
    ]
  });

  // Hooks
  User.beforeCreate(async (user) => {
    if (user.password) {
      user.password = await user.hashPassword(user.password);
    }

    // Generate referral code
    user.referralCode = `REF${Date.now()}${Math.random().toString(36).substr(2, 6).toUpperCase()}`;

    // Set password changed timestamp
    user.passwordChangedAt = new Date();
  });

  User.beforeUpdate(async (user) => {
    if (user.changed('password')) {
      user.password = await user.hashPassword(user.password);
      user.passwordChangedAt = new Date();
    }
  });

  User.afterCreate(async (user) => {
    // Log user creation
    await sequelize.models.AdminLog.create({
      action: 'USER_CREATED',
      userId: user.id,
      adminId: null,
      details: `New user registered: ${user.email}`,
      ipAddress: null,
      userAgent: null
    });
  });

  User.afterUpdate(async (user) => {
    // Log important user updates
    if (user.changed('role') || user.changed('isVerified') || user.changed('isActive')) {
      await sequelize.models.AdminLog.create({
        action: 'USER_UPDATED',
        userId: user.id,
        adminId: null,
        details: `User updated: ${user.email}`,
        ipAddress: null,
        userAgent: null
      });
    }
  });

  return User;
};

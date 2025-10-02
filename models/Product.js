'use strict';
const { Model, Op } = require('sequelize');
const { v4: uuidv4 } = require('uuid');
const slugify = require('slugify');

module.exports = (sequelize, DataTypes) => {
  class Product extends Model {
    /**
     * Helper method for defining associations.
     */
    static associate(models) {
      // Define associations here
      Product.belongsTo(models.Category, {
        foreignKey: 'categoryId',
        as: 'category',
        onDelete: 'SET NULL'
      });

      Product.belongsTo(models.Vendor, {
        foreignKey: 'vendorId',
        as: 'vendor',
        onDelete: 'CASCADE'
      });

      Product.belongsTo(models.User, {
        foreignKey: 'createdBy',
        as: 'creator',
        onDelete: 'SET NULL'
      });

      Product.hasMany(models.ProductVariant, {
        foreignKey: 'productId',
        as: 'variants',
        onDelete: 'CASCADE',
        hooks: true
      });

      Product.hasMany(models.ProductImage, {
        foreignKey: 'productId',
        as: 'images',
        onDelete: 'CASCADE',
        hooks: true
      });

      Product.hasMany(models.Review, {
        foreignKey: 'productId',
        as: 'reviews',
        onDelete: 'CASCADE',
        hooks: true
      });

      Product.hasMany(models.OrderItem, {
        foreignKey: 'productId',
        as: 'orderItems',
        onDelete: 'CASCADE',
        hooks: true
      });

      Product.belongsToMany(models.User, {
        through: models.Wishlist,
        foreignKey: 'productId',
        otherKey: 'userId',
        as: 'wishlistedBy'
      });

      Product.belongsToMany(models.User, {
        through: models.OrderItem,
        foreignKey: 'productId',
        otherKey: 'userId',
        as: 'purchasedBy'
      });

      Product.hasMany(models.ProductAttribute, {
        foreignKey: 'productId',
        as: 'attributes',
        onDelete: 'CASCADE',
        hooks: true
      });

      Product.hasMany(models.InventoryTransaction, {
        foreignKey: 'productId',
        as: 'inventoryTransactions',
        onDelete: 'CASCADE',
        hooks: true
      });

      Product.hasMany(models.ProductDiscount, {
        foreignKey: 'productId',
        as: 'discounts',
        onDelete: 'CASCADE',
        hooks: true
      });

      Product.hasMany(models.CartItem, {
        foreignKey: 'productId',
        as: 'cartItems',
        onDelete: 'CASCADE',
        hooks: true
      });

      Product.hasMany(models.ProductView, {
        foreignKey: 'productId',
        as: 'views',
        onDelete: 'CASCADE',
        hooks: true
      });

      Product.hasMany(models.ProductSearch, {
        foreignKey: 'productId',
        as: 'searches',
        onDelete: 'CASCADE',
        hooks: true
      });

      Product.hasMany(models.Notification, {
        foreignKey: 'productId',
        as: 'notifications',
        onDelete: 'CASCADE',
        hooks: true
      });

      // SEO associations
      Product.hasMany(models.ProductSEO, {
        foreignKey: 'productId',
        as: 'seo',
        onDelete: 'CASCADE',
        hooks: true
      });

      // Analytics associations
      Product.hasMany(models.ProductAnalytics, {
        foreignKey: 'productId',
        as: 'analytics',
        onDelete: 'CASCADE',
        hooks: true
      });
    }

    /**
     * Instance methods
     */

    // Generate slug from name
    generateSlug() {
      return slugify(this.name, {
        lower: true,
        strict: true,
        remove: /[*+~.()'"!:@]/g
      });
    }

    // Get primary image
    getPrimaryImage() {
      return this.images?.find(img => img.isPrimary) || this.images?.[0];
    }

    // Get all images
    getAllImages() {
      return this.images || [];
    }

    // Get average rating
    getAverageRating() {
      if (!this.reviews || this.reviews.length === 0) return 0;

      const totalRating = this.reviews.reduce((sum, review) => sum + review.rating, 0);
      return Math.round((totalRating / this.reviews.length) * 10) / 10;
    }

    // Get review count
    getReviewCount() {
      return this.reviews?.length || 0;
    }

    // Get total sales
    getTotalSales() {
      return this.orderItems?.reduce((sum, item) => sum + item.quantity, 0) || 0;
    }

    // Get total revenue
    getTotalRevenue() {
      return this.orderItems?.reduce((sum, item) => sum + (item.price * item.quantity), 0) || 0;
    }

    // Check if product is in stock
    isInStock() {
      return this.stockQuantity > 0 && this.isActive;
    }

    // Check if product is on sale
    isOnSale() {
      const now = new Date();
      return this.discounts?.some(discount =>
        discount.isActive &&
        discount.startDate <= now &&
        discount.endDate >= now
      ) || false;
    }

    // Get current price (considering discounts)
    getCurrentPrice() {
      if (!this.isOnSale()) return this.price;

      const activeDiscount = this.discounts?.find(discount => {
        const now = new Date();
        return discount.isActive &&
               discount.startDate <= now &&
               discount.endDate >= now;
      });

      if (!activeDiscount) return this.price;

      if (activeDiscount.type === 'percentage') {
        return this.price * (1 - activeDiscount.value / 100);
      } else {
        return Math.max(0, this.price - activeDiscount.value);
      }
    }

    // Get discount percentage
    getDiscountPercentage() {
      if (!this.isOnSale()) return 0;

      const activeDiscount = this.discounts?.find(discount => {
        const now = new Date();
        return discount.isActive &&
               discount.startDate <= now &&
               discount.endDate >= now;
      });

      if (!activeDiscount || activeDiscount.type !== 'percentage') return 0;

      return activeDiscount.value;
    }

    // Get formatted price
    getFormattedPrice(currency = 'USD') {
      const price = this.getCurrentPrice();
      return new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency: currency
      }).format(price);
    }

    // Check if product is new (created within last 30 days)
    isNew() {
      const thirtyDaysAgo = new Date();
      thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
      return this.createdAt > thirtyDaysAgo;
    }

    // Check if product is featured
    isFeatured() {
      return this.isFeatured;
    }

    // Check if product is available for purchase
    isAvailable() {
      return this.isInStock() && this.isActive && !this.isDeleted;
    }

    // Get product variants
    getVariants() {
      return this.variants || [];
    }

    // Get product attributes
    getAttributes() {
      return this.attributes || [];
    }

    // Search in product
    matchesSearch(query) {
      const searchTerm = query.toLowerCase();
      return (
        this.name.toLowerCase().includes(searchTerm) ||
        this.description.toLowerCase().includes(searchTerm) ||
        this.sku.toLowerCase().includes(searchTerm) ||
        this.brand?.toLowerCase().includes(searchTerm) ||
        this.category?.name.toLowerCase().includes(searchTerm) ||
        this.tags?.some(tag => tag.toLowerCase().includes(searchTerm))
      );
    }

    // Get related products
    async getRelatedProducts(limit = 5) {
      const relatedProducts = await sequelize.models.Product.findAll({
        where: {
          id: { [Op.ne]: this.id },
          isActive: true,
          stockQuantity: { [Op.gt]: 0 },
          [Op.or]: [
            { categoryId: this.categoryId },
            { brand: this.brand },
            { vendorId: this.vendorId }
          ]
        },
        limit,
        order: [['popularityScore', 'DESC']],
        include: [
          { model: sequelize.models.Category, as: 'category' },
          { model: sequelize.models.ProductImage, as: 'images', where: { isPrimary: true }, required: false }
        ]
      });

      return relatedProducts;
    }

    // Get product analytics
    async getAnalytics(timeframe = '30d') {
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

      const views = await sequelize.models.ProductView.count({
        where: {
          productId: this.id,
          createdAt: { [Op.gte]: startDate }
        }
      });

      const orders = await sequelize.models.OrderItem.count({
        where: {
          productId: this.id,
          createdAt: { [Op.gte]: startDate }
        },
        include: [{
          model: sequelize.models.Order,
          where: { status: { [Op.in]: ['completed', 'shipped', 'delivered'] } }
        }]
      });

      const revenue = await sequelize.models.OrderItem.sum('totalPrice', {
        where: {
          productId: this.id,
          createdAt: { [Op.gte]: startDate }
        },
        include: [{
          model: sequelize.models.Order,
          where: { status: { [Op.in]: ['completed', 'shipped', 'delivered'] } }
        }]
      });

      return {
        views,
        orders,
        revenue: revenue || 0,
        conversionRate: views > 0 ? (orders / views) * 100 : 0,
        averageOrderValue: orders > 0 ? (revenue || 0) / orders : 0
      };
    }

    // Update popularity score
    async updatePopularityScore() {
      const analytics = await this.getAnalytics('90d');

      // Calculate popularity score based on views, orders, and recency
      const viewScore = Math.min(analytics.views / 100, 10);
      const orderScore = Math.min(analytics.orders / 10, 10);
      const revenueScore = Math.min((analytics.revenue || 0) / 1000, 10);
      const recencyScore = this.isNew() ? 5 : 0;

      this.popularityScore = viewScore + orderScore + revenueScore + recencyScore;
      await this.save({ fields: ['popularityScore'] });
    }

    // Record product view
    async recordView(userId = null, sessionId = null, ipAddress = null, userAgent = null) {
      await sequelize.models.ProductView.create({
        productId: this.id,
        userId,
        sessionId,
        ipAddress,
        userAgent,
        viewedAt: new Date()
      });

      // Update view count
      this.viewCount += 1;
      await this.save({ fields: ['viewCount'] });
    }

    // Add to wishlist
    async addToWishlist(userId) {
      const [wishlist, created] = await sequelize.models.Wishlist.findOrCreate({
        where: { userId, productId: this.id },
        defaults: { addedAt: new Date() }
      });

      return { wishlist, created };
    }

    // Remove from wishlist
    async removeFromWishlist(userId) {
      const deleted = await sequelize.models.Wishlist.destroy({
        where: { userId, productId: this.id }
      });

      return deleted > 0;
    }

    // Check if in user's wishlist
    async isInWishlist(userId) {
      const wishlistItem = await sequelize.models.Wishlist.findOne({
        where: { userId, productId: this.id }
      });

      return !!wishlistItem;
    }

    // Get product recommendations for user
    async getRecommendations(userId, limit = 5) {
      // Get user's purchase history and preferences
      const userOrders = await sequelize.models.Order.findAll({
        where: { userId },
        include: [{
          model: sequelize.models.OrderItem,
          include: [sequelize.models.Product]
        }]
      });

      const purchasedCategories = [...new Set(
        userOrders.flatMap(order =>
          order.OrderItems?.map(item => item.Product?.categoryId).filter(Boolean) || []
        )
      )];

      const purchasedBrands = [...new Set(
        userOrders.flatMap(order =>
          order.OrderItems?.map(item => item.Product?.brand).filter(Boolean) || []
        )
      )];

      // Find similar products
      const recommendations = await sequelize.models.Product.findAll({
        where: {
          id: { [Op.ne]: this.id },
          isActive: true,
          stockQuantity: { [Op.gt]: 0 },
          [Op.or]: [
            { categoryId: { [Op.in]: purchasedCategories } },
            { brand: { [Op.in]: purchasedBrands } }
          ]
        },
        limit,
        order: [['popularityScore', 'DESC']],
        include: [
          { model: sequelize.models.Category, as: 'category' },
          { model: sequelize.models.ProductImage, as: 'images', where: { isPrimary: true }, required: false }
        ]
      });

      return recommendations;
    }

    // Format product data for API response
    toJSON() {
      const values = super.toJSON();

      // Add computed fields
      values.primaryImage = this.getPrimaryImage();
      values.averageRating = this.getAverageRating();
      values.reviewCount = this.getReviewCount();
      values.totalSales = this.getTotalSales();
      values.totalRevenue = this.getTotalRevenue();
      values.isInStock = this.isInStock();
      values.isOnSale = this.isOnSale();
      values.currentPrice = this.getCurrentPrice();
      values.discountPercentage = this.getDiscountPercentage();
      values.formattedPrice = this.getFormattedPrice();
      values.isNew = this.isNew();
      values.isFeatured = this.isFeatured();
      values.isAvailable = this.isAvailable();
      values.slug = this.generateSlug();
      values.variants = this.getVariants();
      values.attributes = this.getAttributes();

      return values;
    }
  }

  Product.init({
    id: {
      type: DataTypes.UUID,
      defaultValue: uuidv4,
      primaryKey: true,
      allowNull: false
    },
    name: {
      type: DataTypes.STRING,
      allowNull: false,
      validate: {
        notEmpty: {
          msg: 'Product name is required'
        },
        len: {
          args: [3, 255],
          msg: 'Product name must be between 3 and 255 characters'
        }
      }
    },
    slug: {
      type: DataTypes.STRING,
      allowNull: true,
      unique: {
        msg: 'Product slug already exists'
      }
    },
    description: {
      type: DataTypes.TEXT,
      allowNull: false,
      validate: {
        notEmpty: {
          msg: 'Product description is required'
        },
        len: {
          args: [10, 5000],
          msg: 'Product description must be between 10 and 5000 characters'
        }
      }
    },
    shortDescription: {
      type: DataTypes.STRING,
      allowNull: true,
      validate: {
        len: {
          args: [10, 500],
          msg: 'Short description must be between 10 and 500 characters'
        }
      }
    },
    sku: {
      type: DataTypes.STRING,
      allowNull: false,
      unique: {
        msg: 'SKU already exists'
      },
      validate: {
        notEmpty: {
          msg: 'SKU is required'
        }
      }
    },
    brand: {
      type: DataTypes.STRING,
      allowNull: true,
      validate: {
        len: {
          args: [2, 100],
          msg: 'Brand name must be between 2 and 100 characters'
        }
      }
    },
    price: {
      type: DataTypes.DECIMAL(10, 2),
      allowNull: false,
      validate: {
        min: {
          args: 0,
          msg: 'Price must be greater than 0'
        }
      }
    },
    compareAtPrice: {
      type: DataTypes.DECIMAL(10, 2),
      allowNull: true,
      validate: {
        min: {
          args: 0,
          msg: 'Compare at price must be greater than 0'
        }
      }
    },
    costPrice: {
      type: DataTypes.DECIMAL(10, 2),
      allowNull: true,
      validate: {
        min: {
          args: 0,
          msg: 'Cost price must be greater than 0'
        }
      }
    },
    stockQuantity: {
      type: DataTypes.INTEGER,
      defaultValue: 0,
      allowNull: false,
      validate: {
        min: {
          args: 0,
          msg: 'Stock quantity cannot be negative'
        }
      }
    },
    minStockLevel: {
      type: DataTypes.INTEGER,
      defaultValue: 5,
      allowNull: false,
      validate: {
        min: {
          args: 0,
          msg: 'Minimum stock level cannot be negative'
        }
      }
    },
    maxStockLevel: {
      type: DataTypes.INTEGER,
      allowNull: true,
      validate: {
        min: {
          args: 1,
          msg: 'Maximum stock level must be greater than 0'
        }
      }
    },
    weight: {
      type: DataTypes.DECIMAL(8, 3),
      allowNull: true,
      validate: {
        min: {
          args: 0,
          msg: 'Weight must be greater than 0'
        }
      }
    },
    dimensions: {
      type: DataTypes.JSON,
      allowNull: true,
      validate: {
        isValidDimensions(value) {
          if (value && (typeof value !== 'object' || value === null)) {
            throw new Error('Dimensions must be an object');
          }
        }
      }
    },
    categoryId: {
      type: DataTypes.UUID,
      allowNull: true,
      references: {
        model: 'Categories',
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
    createdBy: {
      type: DataTypes.UUID,
      allowNull: true,
      references: {
        model: 'Users',
        key: 'id'
      }
    },
    isActive: {
      type: DataTypes.BOOLEAN,
      defaultValue: true,
      allowNull: false
    },
    isFeatured: {
      type: DataTypes.BOOLEAN,
      defaultValue: false,
      allowNull: false
    },
    isDigital: {
      type: DataTypes.BOOLEAN,
      defaultValue: false,
      allowNull: false
    },
    isShippable: {
      type: DataTypes.BOOLEAN,
      defaultValue: true,
      allowNull: false
    },
    requiresShipping: {
      type: DataTypes.BOOLEAN,
      defaultValue: true,
      allowNull: false
    },
    trackQuantity: {
      type: DataTypes.BOOLEAN,
      defaultValue: true,
      allowNull: false
    },
    allowBackorders: {
      type: DataTypes.BOOLEAN,
      defaultValue: false,
      allowNull: false
    },
    requiresTax: {
      type: DataTypes.BOOLEAN,
      defaultValue: true,
      allowNull: false
    },
    taxCode: {
      type: DataTypes.STRING,
      allowNull: true
    },
    tags: {
      type: DataTypes.JSON,
      defaultValue: [],
      allowNull: false,
      validate: {
        isArray(value) {
          if (!Array.isArray(value)) {
            throw new Error('Tags must be an array');
          }
        }
      }
    },
    attributes: {
      type: DataTypes.JSON,
      defaultValue: {},
      allowNull: false
    },
    variants: {
      type: DataTypes.JSON,
      defaultValue: [],
      allowNull: false
    },
    images: {
      type: DataTypes.JSON,
      defaultValue: [],
      allowNull: false
    },
    videos: {
      type: DataTypes.JSON,
      defaultValue: [],
      allowNull: false
    },
    seoTitle: {
      type: DataTypes.STRING,
      allowNull: true,
      validate: {
        len: {
          args: [0, 60],
          msg: 'SEO title must be 60 characters or less'
        }
      }
    },
    seoDescription: {
      type: DataTypes.TEXT,
      allowNull: true,
      validate: {
        len: {
          args: [0, 160],
          msg: 'SEO description must be 160 characters or less'
        }
      }
    },
    seoKeywords: {
      type: DataTypes.JSON,
      defaultValue: [],
      allowNull: false
    },
    viewCount: {
      type: DataTypes.INTEGER,
      defaultValue: 0,
      allowNull: false
    },
    popularityScore: {
      type: DataTypes.DECIMAL(5, 2),
      defaultValue: 0,
      allowNull: false
    },
    averageRating: {
      type: DataTypes.DECIMAL(3, 2),
      defaultValue: 0,
      allowNull: false
    },
    reviewCount: {
      type: DataTypes.INTEGER,
      defaultValue: 0,
      allowNull: false
    },
    salesCount: {
      type: DataTypes.INTEGER,
      defaultValue: 0,
      allowNull: false
    },
    wishlistCount: {
      type: DataTypes.INTEGER,
      defaultValue: 0,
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
    modelName: 'Product',
    tableName: 'Products',
    timestamps: true,
    paranoid: true,
    indexes: [
      {
        unique: true,
        fields: ['sku']
      },
      {
        unique: true,
        fields: ['slug']
      },
      {
        fields: ['name']
      },
      {
        fields: ['categoryId']
      },
      {
        fields: ['vendorId']
      },
      {
        fields: ['isActive']
      },
      {
        fields: ['isFeatured']
      },
      {
        fields: ['price']
      },
      {
        fields: ['averageRating']
      },
      {
        fields: ['popularityScore']
      },
      {
        fields: ['createdAt']
      },
      {
        fields: ['brand']
      },
      {
        fields: ['tags']
      }
    ]
  });

  // Hooks
  Product.beforeCreate(async (product) => {
    // Generate slug
    product.slug = product.generateSlug();

    // Set SEO defaults
    if (!product.seoTitle) {
      product.seoTitle = product.name;
    }

    if (!product.seoDescription) {
      product.seoDescription = product.shortDescription || product.description.substring(0, 160);
    }

    if (product.tags && Array.isArray(product.tags)) {
      product.seoKeywords = product.tags;
    }
  });

  Product.beforeUpdate(async (product) => {
    if (product.changed('name') && !product.changed('slug')) {
      product.slug = product.generateSlug();
    }

    if (product.changed('name') && !product.changed('seoTitle')) {
      product.seoTitle = product.name;
    }

    if ((product.changed('description') || product.changed('shortDescription')) && !product.changed('seoDescription')) {
      product.seoDescription = product.shortDescription || product.description.substring(0, 160);
    }
  });

  Product.afterCreate(async (product) => {
    // Update category product count
    if (product.categoryId) {
      await sequelize.models.Category.increment('productCount', {
        where: { id: product.categoryId }
      });
    }

    // Update vendor product count
    await sequelize.models.Vendor.increment('productCount', {
      where: { id: product.vendorId }
    });
  });

  Product.afterDestroy(async (product) => {
    // Update category product count
    if (product.categoryId) {
      await sequelize.models.Category.decrement('productCount', {
        where: { id: product.categoryId }
      });
    }

    // Update vendor product count
    await sequelize.models.Vendor.decrement('productCount', {
      where: { id: product.vendorId }
    });
  });

  return Product;
};

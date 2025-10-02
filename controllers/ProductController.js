const { Product, Category, Vendor, Review, OrderItem, Wishlist, ProductImage, ProductVariant, ProductAttribute, InventoryTransaction, ProductDiscount, CartItem, ProductView, ProductSearch, Notification, ProductSEO, ProductAnalytics } = require('../models');
const { sequelize, Op } = require('../config/database');
const { v4: uuidv4 } = require('uuid');
const cloudinary = require('../config/cloudinary');
const { setCache, getCache, deleteCache, incrementCounter } = require('../config/redis');
const logger = require('../config/logger');

class ProductController {
  // ========================================
  // BASIC CRUD OPERATIONS
  // ========================================

  /**
   * Get All Products
   * GET /api/v1/products
   */
  async getAllProducts(req, res) {
    try {
      const {
        page = 1,
        limit = 20,
        sortBy = 'createdAt',
        sortOrder = 'DESC',
        category,
        vendor,
        brand,
        priceMin,
        priceMax,
        rating,
        inStock,
        featured,
        onSale,
        search,
        tags,
        attributes,
        location,
        availability,
        condition,
        shipping,
        returns,
        warranty,
        verified,
        popular,
        newArrivals,
        trending,
        recommended,
        userId,
        sessionId
      } = req.query;

      // Build cache key
      const cacheKey = `products:${JSON.stringify(req.query)}`;

      // Check cache first
      const cachedProducts = await getCache(cacheKey);
      if (cachedProducts && process.env.NODE_ENV === 'production') {
        return res.status(200).json({
          success: true,
          data: cachedProducts,
          fromCache: true
        });
      }

      // Build where clause
      const whereClause = {
        isActive: true,
        stockQuantity: { [Op.gt]: 0 }
      };

      // Category filter
      if (category) {
        const categoryIds = category.split(',');
        const categoryTree = await Category.getCategoryTree();
        const categoryIdsWithChildren = [];

        for (const catId of categoryIds) {
          const childIds = await this.getCategoryChildIds(catId);
          categoryIdsWithChildren.push(...childIds);
        }

        whereClause.categoryId = { [Op.in]: categoryIdsWithChildren };
      }

      // Vendor filter
      if (vendor) {
        whereClause.vendorId = { [Op.in]: vendor.split(',') };
      }

      // Brand filter
      if (brand) {
        whereClause.brand = { [Op.in]: brand.split(',') };
      }

      // Price range filter
      if (priceMin || priceMax) {
        whereClause.price = {};
        if (priceMin) whereClause.price[Op.gte] = priceMin;
        if (priceMax) whereClause.price[Op.lte] = priceMax;
      }

      // Rating filter
      if (rating) {
        whereClause.averageRating = { [Op.gte]: rating };
      }

      // Featured filter
      if (featured === 'true') {
        whereClause.isFeatured = true;
      }

      // On sale filter
      if (onSale === 'true') {
        // This would need a more complex query for products on sale
        whereClause.id = { [Op.in]: [] }; // Placeholder
      }

      // Search filter
      if (search) {
        whereClause[Op.or] = [
          { name: { [Op.iLike]: `%${search}%` } },
          { description: { [Op.iLike]: `%${search}%` } },
          { sku: { [Op.iLike]: `%${search}%` } },
          { brand: { [Op.iLike]: `%${search}%` } }
        ];
      }

      // Tags filter
      if (tags) {
        const tagArray = tags.split(',');
        whereClause.tags = { [Op.overlap]: tagArray };
      }

      // Include related models
      const include = [
        {
          model: Category,
          as: 'category',
          attributes: ['id', 'name', 'slug']
        },
        {
          model: Vendor,
          as: 'vendor',
          attributes: ['id', 'storeName', 'storeLogo', 'rating']
        },
        {
          model: ProductImage,
          as: 'images',
          where: { isPrimary: true },
          required: false,
          attributes: ['id', 'url', 'alt']
        },
        {
          model: Review,
          as: 'reviews',
          attributes: [],
          required: false
        }
      ];

      // Build order clause
      let orderClause = [[sortBy, sortOrder]];

      if (popular === 'true') {
        orderClause = [['popularityScore', 'DESC']];
      } else if (newArrivals === 'true') {
        orderClause = [['createdAt', 'DESC']];
      } else if (trending === 'true') {
        orderClause = [['viewCount', 'DESC']];
      }

      // Get products
      const products = await Product.findAndCountAll({
        where: whereClause,
        include,
        attributes: {
          include: [
            [
              sequelize.fn('AVG', sequelize.col('reviews.rating')),
              'averageRating'
            ],
            [
              sequelize.fn('COUNT', sequelize.col('reviews.id')),
              'reviewCount'
            ]
          ]
        },
        group: ['Product.id'],
        order: orderClause,
        limit: parseInt(limit),
        offset: (page - 1) * parseInt(limit),
        subQuery: false
      });

      // Get personalized recommendations if user is logged in
      if (userId && recommended === 'true') {
        const user = await User.findByPk(userId);
        if (user) {
          const recommendations = await user.getRecommendations(5);
          products.rows.unshift(...recommendations.map(p => ({
            ...p.toJSON(),
            isRecommended: true
          })));
        }
      }

      // Record product views for analytics
      if (sessionId) {
        for (const product of products.rows) {
          await this.recordProductView(product.id, userId, sessionId, req.ip, req.get('User-Agent'));
        }
      }

      // Format response
      const responseData = {
        products: products.rows.map(product => ({
          ...product.toJSON(),
          primaryImage: product.getPrimaryImage(),
          averageRating: product.getAverageRating(),
          reviewCount: product.getReviewCount(),
          isInStock: product.isInStock(),
          isOnSale: product.isOnSale(),
          currentPrice: product.getCurrentPrice(),
          discountPercentage: product.getDiscountPercentage(),
          formattedPrice: product.getFormattedPrice()
        })),
        total: products.count.length,
        page: parseInt(page),
        limit: parseInt(limit),
        totalPages: Math.ceil(products.count.length / limit),
        filters: {
          categories: await this.getAvailableCategories(),
          brands: await this.getAvailableBrands(),
          priceRanges: await this.getPriceRanges(),
          tags: await this.getAvailableTags()
        }
      };

      // Cache results
      await setCache(cacheKey, responseData, 300); // Cache for 5 minutes

      res.status(200).json({
        success: true,
        data: responseData,
        fromCache: false
      });

    } catch (error) {
      logger.error('Get all products error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve products. Please try again.'
      });
    }
  }

  /**
   * Get Product by ID
   * GET /api/v1/products/:id
   */
  async getProductById(req, res) {
    try {
      const { id } = req.params;
      const { userId, sessionId } = req.query;

      // Build cache key
      const cacheKey = `product:${id}:${userId || 'anonymous'}`;

      // Check cache first
      const cachedProduct = await getCache(cacheKey);
      if (cachedProduct && process.env.NODE_ENV === 'production') {
        return res.status(200).json({
          success: true,
          data: { product: cachedProduct },
          fromCache: true
        });
      }

      // Get product with all details
      const product = await Product.findByPk(id, {
        include: [
          {
            model: Category,
            as: 'category',
            include: ['parent']
          },
          {
            model: Vendor,
            as: 'vendor',
            include: ['country', 'state', 'city']
          },
          {
            model: ProductImage,
            as: 'images',
            order: [['sortOrder', 'ASC']]
          },
          {
            model: ProductVariant,
            as: 'variants'
          },
          {
            model: ProductAttribute,
            as: 'attributes'
          },
          {
            model: Review,
            as: 'reviews',
            include: [{
              model: User,
              as: 'reviewer',
              attributes: ['id', 'firstName', 'lastName', 'avatar']
            }],
            order: [['createdAt', 'DESC']],
            limit: 10
          },
          {
            model: ProductDiscount,
            as: 'discounts',
            where: {
              isActive: true,
              startDate: { [Op.lte]: new Date() },
              endDate: { [Op.gte]: new Date() }
            },
            required: false
          }
        ]
      });

      if (!product) {
        return res.status(404).json({
          success: false,
          error: 'Product not found'
        });
      }

      // Record product view
      if (sessionId) {
        await this.recordProductView(id, userId, sessionId, req.ip, req.get('User-Agent'));
      }

      // Check if product is in user's wishlist
      let isInWishlist = false;
      if (userId) {
        isInWishlist = await product.isInWishlist(userId);
      }

      // Get related products
      const relatedProducts = await product.getRelatedProducts(8);

      // Get product analytics
      const analytics = await product.getAnalytics('30d');

      // Format product data
      const productData = {
        ...product.toJSON(),
        isInWishlist,
        relatedProducts,
        analytics,
        breadcrumb: await Category.getCategoryPath(product.categoryId)
      };

      // Cache product data
      await setCache(cacheKey, productData, 1800); // Cache for 30 minutes

      res.status(200).json({
        success: true,
        data: { product: productData },
        fromCache: false
      });

    } catch (error) {
      logger.error('Get product by ID error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve product. Please try again.'
      });
    }
  }

  /**
   * Create Product
   * POST /api/v1/products
   */
  async createProduct(req, res) {
    const transaction = await sequelize.transaction();

    try {
      const {
        name,
        description,
        shortDescription,
        sku,
        brand,
        price,
        compareAtPrice,
        costPrice,
        stockQuantity,
        minStockLevel,
        maxStockLevel,
        weight,
        dimensions,
        categoryId,
        tags,
        attributes,
        variants,
        images,
        videos,
        seoTitle,
        seoDescription,
        seoKeywords,
        metadata,
        isActive = true,
        isFeatured = false,
        isDigital = false,
        isShippable = true,
        requiresShipping = true,
        trackQuantity = true,
        allowBackorders = false,
        requiresTax = true,
        taxCode
      } = req.body;

      const { userId } = req.user;

      // Validate required fields
      if (!name || !description || !sku || !price || !categoryId) {
        await transaction.rollback();
        return res.status(400).json({
          success: false,
          error: 'Name, description, SKU, price, and category are required'
        });
      }

      // Check if SKU already exists
      const existingProduct = await Product.findOne({
        where: { sku },
        transaction
      });

      if (existingProduct) {
        await transaction.rollback();
        return res.status(409).json({
          success: false,
          error: 'SKU already exists'
        });
      }

      // Get vendor ID (assuming user is a vendor or admin)
      let vendorId = null;
      if (req.user.role === 'vendor') {
        const vendor = await Vendor.findOne({
          where: { userId },
          transaction
        });
        if (!vendor) {
          await transaction.rollback();
          return res.status(403).json({
            success: false,
            error: 'Vendor profile not found'
          });
        }
        vendorId = vendor.id;
      }

      // Create product
      const product = await Product.create({
        name,
        description,
        shortDescription,
        sku,
        brand,
        price,
        compareAtPrice,
        costPrice,
        stockQuantity,
        minStockLevel,
        maxStockLevel,
        weight,
        dimensions,
        categoryId,
        vendorId,
        createdBy: userId,
        tags,
        attributes,
        variants,
        images,
        videos,
        seoTitle,
        seoDescription,
        seoKeywords,
        metadata,
        isActive,
        isFeatured,
        isDigital,
        isShippable,
        requiresShipping,
        trackQuantity,
        allowBackorders,
        requiresTax,
        taxCode
      }, { transaction });

      // Create product images
      if (images && Array.isArray(images)) {
        for (let i = 0; i < images.length; i++) {
          const image = images[i];
          await ProductImage.create({
            productId: product.id,
            url: image.url,
            alt: image.alt || `${product.name} - Image ${i + 1}`,
            isPrimary: i === 0,
            sortOrder: i,
            uploadedBy: userId
          }, { transaction });
        }
      }

      // Create product variants
      if (variants && Array.isArray(variants)) {
        for (const variant of variants) {
          await ProductVariant.create({
            productId: product.id,
            name: variant.name,
            sku: variant.sku,
            price: variant.price,
            stockQuantity: variant.stockQuantity,
            attributes: variant.attributes,
            image: variant.image,
            isActive: true
          }, { transaction });
        }
      }

      // Create product attributes
      if (attributes && Array.isArray(attributes)) {
        for (const attribute of attributes) {
          await ProductAttribute.create({
            productId: product.id,
            name: attribute.name,
            value: attribute.value,
            isVisible: attribute.isVisible !== false,
            isSearchable: attribute.isSearchable || false
          }, { transaction });
        }
      }

      // Create initial inventory transaction
      if (stockQuantity > 0) {
        await InventoryTransaction.create({
          productId: product.id,
          type: 'stock_in',
          quantity: stockQuantity,
          reason: 'initial_stock',
          notes: 'Initial stock added during product creation',
          performedBy: userId,
          metadata: {
            source: 'product_creation',
            createdAt: new Date()
          }
        }, { transaction });
      }

      // Create product SEO data
      if (seoTitle || seoDescription) {
        await ProductSEO.create({
          productId: product.id,
          title: seoTitle,
          description: seoDescription,
          keywords: seoKeywords,
          metaRobots: 'index,follow',
          canonicalUrl: null,
          ogTitle: seoTitle,
          ogDescription: seoDescription,
          ogImage: images?.[0]?.url
        }, { transaction });
      }

      // Update category product count
      if (categoryId) {
        await Category.increment('productCount', {
          where: { id: categoryId },
          transaction
        });
      }

      // Update vendor product count
      if (vendorId) {
        await Vendor.increment('productCount', {
          where: { id: vendorId },
          transaction
        });
      }

      await transaction.commit();

      // Clear relevant caches
      await this.clearProductCaches();

      // Send notification to vendor
      await Notification.create({
        userId,
        type: 'product_created',
        title: 'Product Created',
        message: `Your product "${product.name}" has been created successfully.`,
        data: {
          productId: product.id,
          productName: product.name
        }
      });

      // Track product creation
      await this.trackProductEvent(product.id, 'product_created', {
        userId,
        categoryId,
        vendorId,
        price,
        stockQuantity
      });

      res.status(201).json({
        success: true,
        message: 'Product created successfully',
        data: { product }
      });

    } catch (error) {
      await transaction.rollback();
      logger.error('Create product error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to create product. Please try again.'
      });
    }
  }

  /**
   * Update Product
   * PUT /api/v1/products/:id
   */
  async updateProduct(req, res) {
    const transaction = await sequelize.transaction();

    try {
      const { id } = req.params;
      const updateData = req.body;
      const { userId } = req.user;

      // Find product
      const product = await Product.findByPk(id, { transaction });

      if (!product) {
        await transaction.rollback();
        return res.status(404).json({
          success: false,
          error: 'Product not found'
        });
      }

      // Check permissions
      if (product.vendorId && product.vendorId !== req.user.vendorId && req.user.role !== 'admin') {
        await transaction.rollback();
        return res.status(403).json({
          success: false,
          error: 'You do not have permission to update this product'
        });
      }

      // Update product
      await product.update(updateData, { transaction });

      // Update product images if provided
      if (updateData.images) {
        // Remove existing images
        await ProductImage.destroy({
          where: { productId: id },
          transaction
        });

        // Add new images
        for (let i = 0; i < updateData.images.length; i++) {
          const image = updateData.images[i];
          await ProductImage.create({
            productId: id,
            url: image.url,
            alt: image.alt || `${product.name} - Image ${i + 1}`,
            isPrimary: i === 0,
            sortOrder: i,
            uploadedBy: userId
          }, { transaction });
        }
      }

      // Update product variants if provided
      if (updateData.variants) {
        // Remove existing variants
        await ProductVariant.destroy({
          where: { productId: id },
          transaction
        });

        // Add new variants
        for (const variant of updateData.variants) {
          await ProductVariant.create({
            productId: id,
            name: variant.name,
            sku: variant.sku,
            price: variant.price,
            stockQuantity: variant.stockQuantity,
            attributes: variant.attributes,
            image: variant.image,
            isActive: true
          }, { transaction });
        }
      }

      // Update product attributes if provided
      if (updateData.attributes) {
        // Remove existing attributes
        await ProductAttribute.destroy({
          where: { productId: id },
          transaction
        });

        // Add new attributes
        for (const attribute of updateData.attributes) {
          await ProductAttribute.create({
            productId: id,
            name: attribute.name,
            value: attribute.value,
            isVisible: attribute.isVisible !== false,
            isSearchable: attribute.isSearchable || false
          }, { transaction });
        }
      }

      // Create inventory transaction if stock changed
      if (updateData.stockQuantity !== undefined && updateData.stockQuantity !== product.stockQuantity) {
        const quantityDiff = updateData.stockQuantity - product.stockQuantity;

        await InventoryTransaction.create({
          productId: id,
          type: quantityDiff > 0 ? 'stock_in' : 'stock_out',
          quantity: Math.abs(quantityDiff),
          reason: 'manual_adjustment',
          notes: `Stock adjusted from ${product.stockQuantity} to ${updateData.stockQuantity}`,
          performedBy: userId,
          metadata: {
            source: 'manual_update',
            previousQuantity: product.stockQuantity,
            newQuantity: updateData.stockQuantity,
            createdAt: new Date()
          }
        }, { transaction });
      }

      await transaction.commit();

      // Clear relevant caches
      await this.clearProductCaches(id);

      // Send notification
      await Notification.create({
        userId,
        type: 'product_updated',
        title: 'Product Updated',
        message: `Your product "${product.name}" has been updated successfully.`,
        data: {
          productId: product.id,
          productName: product.name,
          updatedFields: Object.keys(updateData)
        }
      });

      // Track product update
      await this.trackProductEvent(id, 'product_updated', {
        userId,
        updatedFields: Object.keys(updateData)
      });

      res.status(200).json({
        success: true,
        message: 'Product updated successfully',
        data: { product }
      });

    } catch (error) {
      await transaction.rollback();
      logger.error('Update product error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to update product. Please try again.'
      });
    }
  }

  /**
   * Delete Product
   * DELETE /api/v1/products/:id
   */
  async deleteProduct(req, res) {
    const transaction = await sequelize.transaction();

    try {
      const { id } = req.params;
      const { userId } = req.user;

      // Find product
      const product = await Product.findByPk(id, {
        include: [{
          model: Category,
          as: 'category'
        }, {
          model: Vendor,
          as: 'vendor'
        }],
        transaction
      });

      if (!product) {
        await transaction.rollback();
        return res.status(404).json({
          success: false,
          error: 'Product not found'
        });
      }

      // Check permissions
      if (product.vendorId && product.vendorId !== req.user.vendorId && req.user.role !== 'admin') {
        await transaction.rollback();
        return res.status(403).json({
          success: false,
          error: 'You do not have permission to delete this product'
        });
      }

      // Soft delete product
      await product.destroy({ transaction });

      // Update category product count
      if (product.categoryId) {
        await Category.decrement('productCount', {
          where: { id: product.categoryId },
          transaction
        });
      }

      // Update vendor product count
      if (product.vendorId) {
        await Vendor.decrement('productCount', {
          where: { id: product.vendorId },
          transaction
        });
      }

      await transaction.commit();

      // Clear relevant caches
      await this.clearProductCaches(id);

      // Send notification
      await Notification.create({
        userId,
        type: 'product_deleted',
        title: 'Product Deleted',
        message: `Your product "${product.name}" has been deleted.`,
        data: {
          productId: product.id,
          productName: product.name
        }
      });

      // Track product deletion
      await this.trackProductEvent(id, 'product_deleted', {
        userId,
        categoryId: product.categoryId,
        vendorId: product.vendorId
      });

      res.status(200).json({
        success: true,
        message: 'Product deleted successfully'
      });

    } catch (error) {
      await transaction.rollback();
      logger.error('Delete product error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to delete product. Please try again.'
      });
    }
  }

  // ========================================
  // SEARCH AND FILTERING
  // ========================================

  /**
   * Search Products
   * GET /api/v1/products/search
   */
  async searchProducts(req, res) {
    try {
      const {
        q: query,
        page = 1,
        limit = 20,
        sortBy = 'relevance',
        sortOrder = 'DESC',
        category,
        priceMin,
        priceMax,
        rating,
        inStock,
        brand,
        location,
        userId,
        sessionId
      } = req.query;

      if (!query) {
        return res.status(400).json({
          success: false,
          error: 'Search query is required'
        });
      }

      // Build cache key
      const cacheKey = `search:${query}:${JSON.stringify(req.query)}`;

      // Check cache first
      const cachedResults = await getCache(cacheKey);
      if (cachedResults && process.env.NODE_ENV === 'production') {
        return res.status(200).json({
          success: true,
          data: cachedResults,
          fromCache: true
        });
      }

      // Record search query
      if (sessionId) {
        await ProductSearch.create({
          query,
          userId,
          sessionId,
          resultsCount: 0, // Will be updated after search
          ipAddress: req.ip,
          userAgent: req.get('User-Agent')
        });
      }

      // Build search where clause
      const whereClause = {
        isActive: true,
        stockQuantity: { [Op.gt]: 0 },
        [Op.or]: [
          { name: { [Op.iLike]: `%${query}%` } },
          { description: { [Op.iLike]: `%${query}%` } },
          { sku: { [Op.iLike]: `%${query}%` } },
          { brand: { [Op.iLike]: `%${query}%` } },
          { '$category.name$': { [Op.iLike]: `%${query}%` } }
        ]
      };

      // Apply filters
      if (category) {
        const categoryIds = category.split(',');
        const categoryTree = await Category.getCategoryTree();
        const categoryIdsWithChildren = [];

        for (const catId of categoryIds) {
          const childIds = await this.getCategoryChildIds(catId);
          categoryIdsWithChildren.push(...childIds);
        }

        whereClause.categoryId = { [Op.in]: categoryIdsWithChildren };
      }

      if (brand) {
        whereClause.brand = { [Op.in]: brand.split(',') };
      }

      if (priceMin || priceMax) {
        whereClause.price = {};
        if (priceMin) whereClause.price[Op.gte] = priceMin;
        if (priceMax) whereClause.price[Op.lte] = priceMax;
      }

      if (rating) {
        whereClause.averageRating = { [Op.gte]: rating };
      }

      // Include related models
      const include = [
        {
          model: Category,
          as: 'category',
          attributes: ['id', 'name', 'slug']
        },
        {
          model: Vendor,
          as: 'vendor',
          attributes: ['id', 'storeName', 'storeLogo']
        },
        {
          model: ProductImage,
          as: 'images',
          where: { isPrimary: true },
          required: false
        },
        {
          model: Review,
          as: 'reviews',
          attributes: [],
          required: false
        }
      ];

      // Build order clause
      let orderClause;
      switch (sortBy) {
        case 'relevance':
          orderClause = [
            [sequelize.literal(`CASE WHEN name ILIKE '%${query}%' THEN 1 ELSE 0 END`), 'DESC'],
            ['popularityScore', 'DESC']
          ];
          break;
        case 'price_asc':
          orderClause = [['price', 'ASC']];
          break;
        case 'price_desc':
          orderClause = [['price', 'DESC']];
          break;
        case 'rating':
          orderClause = [['averageRating', 'DESC']];
          break;
        case 'newest':
          orderClause = [['createdAt', 'DESC']];
          break;
        case 'popular':
          orderClause = [['popularityScore', 'DESC']];
          break;
        default:
          orderClause = [['popularityScore', 'DESC']];
      }

      // Get search results
      const products = await Product.findAndCountAll({
        where: whereClause,
        include,
        attributes: {
          include: [
            [
              sequelize.fn('AVG', sequelize.col('reviews.rating')),
              'averageRating'
            ],
            [
              sequelize.fn('COUNT', sequelize.col('reviews.id')),
              'reviewCount'
            ]
          ]
        },
        group: ['Product.id'],
        order: orderClause,
        limit: parseInt(limit),
        offset: (page - 1) * parseInt(limit),
        subQuery: false
      });

      // Update search record with results count
      if (sessionId) {
        await ProductSearch.update(
          { resultsCount: products.count.length },
          { where: { query, sessionId, createdAt: { [Op.gte]: new Date(Date.now() - 300000) } } }
        );
      }

      // Get search suggestions
      const suggestions = await this.getSearchSuggestions(query);

      // Get search filters
      const filters = await this.getSearchFilters(query);

      // Format response
      const responseData = {
        query,
        products: products.rows.map(product => ({
          ...product.toJSON(),
          relevanceScore: this.calculateRelevanceScore(product, query)
        })),
        total: products.count.length,
        page: parseInt(page),
        limit: parseInt(limit),
        totalPages: Math.ceil(products.count.length / limit),
        suggestions,
        filters,
        searchTime: Date.now()
      };

      // Cache results
      await setCache(cacheKey, responseData, 600); // Cache for 10 minutes

      res.status(200).json({
        success: true,
        data: responseData,
        fromCache: false
      });

    } catch (error) {
      logger.error('Search products error:', error);
      res.status(500).json({
        success: false,
        error: 'Search failed. Please try again.'
      });
    }
  }

  /**
   * Get Search Suggestions
   * GET /api/v1/products/search/suggestions
   */
  async getSearchSuggestions(req, res) {
    try {
      const { q: query } = req.query;

      if (!query || query.length < 2) {
        return res.status(400).json({
          success: false,
          error: 'Query must be at least 2 characters'
        });
      }

      // Build cache key
      const cacheKey = `search_suggestions:${query}`;

      // Check cache first
      const cachedSuggestions = await getCache(cacheKey);
      if (cachedSuggestions) {
        return res.status(200).json({
          success: true,
          data: cachedSuggestions,
          fromCache: true
        });
      }

      // Get suggestions from different sources
      const suggestions = {
        products: await this.getProductSuggestions(query),
        categories: await this.getCategorySuggestions(query),
        brands: await this.getBrandSuggestions(query),
        popular: await this.getPopularSuggestions(query)
      };

      // Cache suggestions
      await setCache(cacheKey, suggestions, 3600); // Cache for 1 hour

      res.status(200).json({
        success: true,
        data: suggestions,
        fromCache: false
      });

    } catch (error) {
      logger.error('Get search suggestions error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to get search suggestions. Please try again.'
      });
    }
  }

  // ========================================
  // PRODUCT IMAGES AND MEDIA
  // ========================================

  /**
   * Upload Product Image
   * POST /api/v1/products/:id/images
   */
  async uploadProductImage(req, res) {
    try {
      const { id } = req.params;
      const { isPrimary = false, alt } = req.body;
      const { userId } = req.user;

      // Find product
      const product = await Product.findByPk(id);

      if (!product) {
        return res.status(404).json({
          success: false,
          error: 'Product not found'
        });
      }

      // Check permissions
      if (product.vendorId && product.vendorId !== req.user.vendorId && req.user.role !== 'admin') {
        return res.status(403).json({
          success: false,
          error: 'You do not have permission to upload images for this product'
        });
      }

      if (!req.file) {
        return res.status(400).json({
          success: false,
          error: 'No image file provided'
        });
      }

      // Upload to Cloudinary
      const result = await cloudinary.uploader.upload(req.file.path, {
        folder: `products/${id}`,
        transformation: [
          { width: 800, height: 800, crop: 'fill' },
          { quality: 'auto' }
        ]
      });

      // If setting as primary, unset other primary images
      if (isPrimary) {
        await ProductImage.update(
          { isPrimary: false },
          { where: { productId: id } }
        );
      }

      // Get next sort order
      const lastImage = await ProductImage.findOne({
        where: { productId: id },
        order: [['sortOrder', 'DESC']]
      });

      const sortOrder = (lastImage?.sortOrder || 0) + 1;

      // Create product image record
      const productImage = await ProductImage.create({
        productId: id,
        url: result.secure_url,
        alt: alt || `${product.name} image`,
        isPrimary,
        sortOrder,
        uploadedBy: userId,
        metadata: {
          cloudinaryId: result.public_id,
          width: result.width,
          height: result.height,
          format: result.format,
          bytes: result.bytes
        }
      });

      // Clear product cache
      await this.clearProductCaches(id);

      // Track image upload
      await this.trackProductEvent(id, 'image_uploaded', {
        userId,
        imageId: productImage.id,
        isPrimary
      });

      res.status(201).json({
        success: true,
        message: 'Image uploaded successfully',
        data: { image: productImage }
      });

    } catch (error) {
      logger.error('Upload product image error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to upload image. Please try again.'
      });
    }
  }

  /**
   * Delete Product Image
   * DELETE /api/v1/products/:id/images/:imageId
   */
  async deleteProductImage(req, res) {
    try {
      const { id, imageId } = req.params;
      const { userId } = req.user;

      // Find image
      const image = await ProductImage.findOne({
        where: { id: imageId, productId: id }
      });

      if (!image) {
        return res.status(404).json({
          success: false,
          error: 'Image not found'
        });
      }

      // Check permissions
      const product = await Product.findByPk(id);
      if (product.vendorId && product.vendorId !== req.user.vendorId && req.user.role !== 'admin') {
        return res.status(403).json({
          success: false,
          error: 'You do not have permission to delete this image'
        });
      }

      // Delete from Cloudinary
      if (image.metadata?.cloudinaryId) {
        await cloudinary.uploader.destroy(image.metadata.cloudinaryId);
      }

      // Delete image record
      await image.destroy();

      // If this was the primary image, set another as primary
      if (image.isPrimary) {
        const nextImage = await ProductImage.findOne({
          where: { productId: id },
          order: [['sortOrder', 'ASC']]
        });

        if (nextImage) {
          nextImage.isPrimary = true;
          await nextImage.save();
        }
      }

      // Clear product cache
      await this.clearProductCaches(id);

      // Track image deletion
      await this.trackProductEvent(id, 'image_deleted', {
        userId,
        imageId
      });

      res.status(200).json({
        success: true,
        message: 'Image deleted successfully'
      });

    } catch (error) {
      logger.error('Delete product image error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to delete image. Please try again.'
      });
    }
  }

  // ========================================
  // PRODUCT INVENTORY MANAGEMENT
  // ========================================

  /**
   * Update Product Stock
   * PUT /api/v1/products/:id/stock
   */
  async updateStock(req, res) {
    const transaction = await sequelize.transaction();

    try {
      const { id } = req.params;
      const {
        stockQuantity,
        reason = 'manual_adjustment',
        notes,
        location
      } = req.body;
      const { userId } = req.user;

      // Find product
      const product = await Product.findByPk(id, { transaction });

      if (!product) {
        await transaction.rollback();
        return res.status(404).json({
          success: false,
          error: 'Product not found'
        });
      }

      // Check permissions
      if (product.vendorId && product.vendorId !== req.user.vendorId && req.user.role !== 'admin') {
        await transaction.rollback();
        return res.status(403).json({
          success: false,
          error: 'You do not have permission to update stock for this product'
        });
      }

      const oldQuantity = product.stockQuantity;
      const quantityDiff = stockQuantity - oldQuantity;

      // Update product stock
      product.stockQuantity = stockQuantity;
      await product.save({ transaction });

      // Create inventory transaction
      await InventoryTransaction.create({
        productId: id,
        type: quantityDiff > 0 ? 'stock_in' : 'stock_out',
        quantity: Math.abs(quantityDiff),
        reason,
        notes,
        location,
        performedBy: userId,
        metadata: {
          source: 'manual_update',
          previousQuantity: oldQuantity,
          newQuantity: stockQuantity,
          createdAt: new Date()
        }
      }, { transaction });

      await transaction.commit();

      // Clear product cache
      await this.clearProductCaches(id);

      // Send low stock notification if needed
      if (stockQuantity <= product.minStockLevel) {
        await this.sendLowStockNotification(product, stockQuantity);
      }

      // Track stock update
      await this.trackProductEvent(id, 'stock_updated', {
        userId,
        oldQuantity,
        newQuantity: stockQuantity,
        quantityDiff,
        reason
      });

      res.status(200).json({
        success: true,
        message: 'Stock updated successfully',
        data: {
          productId: id,
          oldQuantity,
          newQuantity: stockQuantity,
          quantityDiff
        }
      });

    } catch (error) {
      await transaction.rollback();
      logger.error('Update stock error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to update stock. Please try again.'
      });
    }
  }

  /**
   * Get Product Inventory History
   * GET /api/v1/products/:id/inventory
   */
  async getInventoryHistory(req, res) {
    try {
      const { id } = req.params;
      const {
        page = 1,
        limit = 20,
        type,
        reason,
        startDate,
        endDate
      } = req.query;

      // Find product
      const product = await Product.findByPk(id);

      if (!product) {
        return res.status(404).json({
          success: false,
          error: 'Product not found'
        });
      }

      // Check permissions
      if (product.vendorId && product.vendorId !== req.user.vendorId && req.user.role !== 'admin') {
        return res.status(403).json({
          success: false,
          error: 'You do not have permission to view inventory history for this product'
        });
      }

      // Build where clause
      const whereClause = { productId: id };

      if (type) {
        whereClause.type = type;
      }

      if (reason) {
        whereClause.reason = reason;
      }

      if (startDate || endDate) {
        whereClause.createdAt = {};
        if (startDate) whereClause.createdAt[Op.gte] = new Date(startDate);
        if (endDate) whereClause.createdAt[Op.lte] = new Date(endDate);
      }

      // Get inventory transactions
      const transactions = await InventoryTransaction.findAndCountAll({
        where: whereClause,
        include: [{
          model: User,
          as: 'performer',
          attributes: ['id', 'firstName', 'lastName']
        }],
        order: [['createdAt', 'DESC']],
        limit: parseInt(limit),
        offset: (page - 1) * parseInt(limit)
      });

      res.status(200).json({
        success: true,
        data: {
          transactions: transactions.rows,
          total: transactions.count,
          page: parseInt(page),
          limit: parseInt(limit),
          totalPages: Math.ceil(transactions.count / limit)
        }
      });

    } catch (error) {
      logger.error('Get inventory history error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve inventory history. Please try again.'
      });
    }
  }

  // ========================================
  // PRODUCT ANALYTICS AND INSIGHTS
  // ========================================

  /**
   * Get Product Analytics
   * GET /api/v1/products/:id/analytics
   */
  async getProductAnalytics(req, res) {
    try {
      const { id } = req.params;
      const { timeframe = '30d' } = req.query;

      // Find product
      const product = await Product.findByPk(id);

      if (!product) {
        return res.status(404).json({
          success: false,
          error: 'Product not found'
        });
      }

      // Check permissions
      if (product.vendorId && product.vendorId !== req.user.vendorId && req.user.role !== 'admin') {
        return res.status(403).json({
          success: false,
          error: 'You do not have permission to view analytics for this product'
        });
      }

      // Get analytics data
      const analytics = await product.getAnalytics(timeframe);

      // Get additional analytics
      const viewAnalytics = await this.getProductViewAnalytics(id, timeframe);
      const salesAnalytics = await this.getProductSalesAnalytics(id, timeframe);
      const conversionAnalytics = await this.getProductConversionAnalytics(id, timeframe);

      res.status(200).json({
        success: true,
        data: {
          ...analytics,
          views: viewAnalytics,
          sales: salesAnalytics,
          conversion: conversionAnalytics,
          timeframe
        }
      });

    } catch (error) {
      logger.error('Get product analytics error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve analytics. Please try again.'
      });
    }
  }

  /**
   * Get Product Recommendations
   * GET /api/v1/products/:id/recommendations
   */
  async getProductRecommendations(req, res) {
    try {
      const { id } = req.params;
      const { limit = 10, userId } = req.query;

      // Find product
      const product = await Product.findByPk(id);

      if (!product) {
        return res.status(404).json({
          success: false,
          error: 'Product not found'
        });
      }

      // Get recommendations
      const recommendations = await product.getRelatedProducts(parseInt(limit));

      // Get personalized recommendations if user is logged in
      let personalizedRecommendations = [];
      if (userId) {
        const user = await User.findByPk(userId);
        if (user) {
          personalizedRecommendations = await user.getRecommendations(parseInt(limit));
        }
      }

      res.status(200).json({
        success: true,
        data: {
          related: recommendations,
          personalized: personalizedRecommendations,
          basedOn: 'category_brand_vendor'
        }
      });

    } catch (error) {
      logger.error('Get product recommendations error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve recommendations. Please try again.'
      });
    }
  }

  // ========================================
  // PRODUCT REVIEWS AND RATINGS
  // ========================================

  /**
   * Get Product Reviews
   * GET /api/v1/products/:id/reviews
   */
  async getProductReviews(req, res) {
    try {
      const { id } = req.params;
      const {
        page = 1,
        limit = 10,
        rating,
        verified,
        sortBy = 'createdAt',
        sortOrder = 'DESC'
      } = req.query;

      // Find product
      const product = await Product.findByPk(id);

      if (!product) {
        return res.status(404).json({
          success: false,
          error: 'Product not found'
        });
      }

      // Get reviews
      const reviewsData = await Review.getProductReviews(id, {
        page: parseInt(page),
        limit: parseInt(limit),
        rating: rating ? parseInt(rating) : null,
        verified: verified === 'true',
        sortBy,
        sortOrder
      });

      // Get rating distribution
      const ratingDistribution = await Review.getProductRatingDistribution(id);

      res.status(200).json({
        success: true,
        data: {
          reviews: reviewsData.reviews,
          total: reviewsData.total,
          page: reviewsData.page,
          limit: reviewsData.limit,
          totalPages: reviewsData.totalPages,
          ratingDistribution,
          averageRating: product.getAverageRating(),
          totalReviews: product.getReviewCount()
        }
      });

    } catch (error) {
      logger.error('Get product reviews error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve reviews. Please try again.'
      });
    }
  }

  /**
   * Add Product Review
   * POST /api/v1/products/:id/reviews
   */
  async addProductReview(req, res) {
    const transaction = await sequelize.transaction();

    try {
      const { id } = req.params;
      const {
        rating,
        title,
        content,
        pros,
        cons,
        isRecommended = true,
        images,
        videos
      } = req.body;
      const { userId } = req.user;

      // Find product
      const product = await Product.findByPk(id, { transaction });

      if (!product) {
        await transaction.rollback();
        return res.status(404).json({
          success: false,
          error: 'Product not found'
        });
      }

      // Validate rating
      if (!rating || rating < 1 || rating > 5) {
        await transaction.rollback();
        return res.status(400).json({
          success: false,
          error: 'Rating must be between 1 and 5'
        });
      }

      // Check if user already reviewed this product
      const existingReview = await Review.findOne({
        where: { productId: id, userId },
        transaction
      });

      if (existingReview) {
        await transaction.rollback();
        return res.status(409).json({
          success: false,
          error: 'You have already reviewed this product'
        });
      }

      // Check if user purchased this product
      const hasPurchased = await this.checkUserPurchasedProduct(userId, id);

      // Create review
      const review = await Review.create({
        userId,
        productId: id,
        rating,
        title,
        content,
        pros,
        cons,
        isRecommended,
        isVerifiedPurchase: hasPurchased,
        status: 'pending' // Reviews need moderation
      }, { transaction });

      // Add review images if provided
      if (images && Array.isArray(images)) {
        for (const imageUrl of images) {
          await ReviewImage.create({
            reviewId: review.id,
            url: imageUrl,
            uploadedBy: userId
          }, { transaction });
        }
      }

      // Add review videos if provided
      if (videos && Array.isArray(videos)) {
        for (const videoData of videos) {
          await ReviewVideo.create({
            reviewId: review.id,
            url: videoData.url,
            thumbnail: videoData.thumbnail,
            duration: videoData.duration,
            uploadedBy: userId
          }, { transaction });
        }
      }

      await transaction.commit();

      // Update product average rating if review is approved
      if (review.status === 'approved') {
        await product.updateAverageRating();
      }

      // Send notification to vendor
      if (product.vendorId) {
        await Notification.create({
          userId: product.vendorId,
          type: 'new_review',
          title: 'New Review Received',
          message: `New ${rating}-star review for ${product.name}`,
          data: {
            reviewId: review.id,
            productId: id,
            rating
          }
        });
      }

      // Track review submission
      await this.trackProductEvent(id, 'review_added', {
        userId,
        rating,
        isVerifiedPurchase: hasPurchased
      });

      res.status(201).json({
        success: true,
        message: 'Review submitted successfully and is pending moderation',
        data: { review }
      });

    } catch (error) {
      await transaction.rollback();
      logger.error('Add product review error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to submit review. Please try again.'
      });
    }
  }

  // ========================================
  // WISHLIST MANAGEMENT
  // ========================================

  /**
   * Add Product to Wishlist
   * POST /api/v1/products/:id/wishlist
   */
  async addToWishlist(req, res) {
    try {
      const { id } = req.params;
      const { userId } = req.user;

      // Find product
      const product = await Product.findByPk(id);

      if (!product) {
        return res.status(404).json({
          success: false,
          error: 'Product not found'
        });
      }

      // Add to wishlist
      const { wishlist, created } = await product.addToWishlist(userId);

      if (!created) {
        return res.status(409).json({
          success: false,
          error: 'Product is already in your wishlist'
        });
      }

      // Update product wishlist count
      product.wishlistCount += 1;
      await product.save();

      // Track wishlist addition
      await this.trackProductEvent(id, 'added_to_wishlist', {
        userId
      });

      res.status(201).json({
        success: true,
        message: 'Product added to wishlist',
        data: { wishlist }
      });

    } catch (error) {
      logger.error('Add to wishlist error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to add to wishlist. Please try again.'
      });
    }
  }

  /**
   * Remove Product from Wishlist
   * DELETE /api/v1/products/:id/wishlist
   */
  async removeFromWishlist(req, res) {
    try {
      const { id } = req.params;
      const { userId } = req.user;

      // Find product
      const product = await Product.findByPk(id);

      if (!product) {
        return res.status(404).json({
          success: false,
          error: 'Product not found'
        });
      }

      // Remove from wishlist
      const removed = await product.removeFromWishlist(userId);

      if (!removed) {
        return res.status(404).json({
          success: false,
          error: 'Product not found in wishlist'
        });
      }

      // Update product wishlist count
      product.wishlistCount = Math.max(0, product.wishlistCount - 1);
      await product.save();

      // Track wishlist removal
      await this.trackProductEvent(id, 'removed_from_wishlist', {
        userId
      });

      res.status(200).json({
        success: true,
        message: 'Product removed from wishlist'
      });

    } catch (error) {
      logger.error('Remove from wishlist error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to remove from wishlist. Please try again.'
      });
    }
  }

  // ========================================
  // UTILITY METHODS
  // ========================================

  /**
   * Get Category Child IDs
   */
  async getCategoryChildIds(parentId) {
    const childIds = [parentId];
    const children = await Category.findAll({
      where: { parentId },
      attributes: ['id']
    });

    for (const child of children) {
      const grandChildIds = await this.getCategoryChildIds(child.id);
      childIds.push(...grandChildIds);
    }

    return childIds;
  }

  /**
   * Get Available Categories
   */
  async getAvailableCategories() {
    const categories = await Category.findAll({
      where: { isActive: true },
      attributes: ['id', 'name', 'slug', 'productCount'],
      order: [['name', 'ASC']]
    });

    return categories;
  }

  /**
   * Get Available Brands
   */
  async getAvailableBrands() {
    const brands = await Product.findAll({
      where: { isActive: true },
      attributes: [
        [sequelize.fn('DISTINCT', sequelize.col('brand')), 'brand']
      ],
      where: {
        brand: { [Op.ne]: null }
      },
      order: [['brand', 'ASC']],
      raw: true
    });

    return brands.map(b => b.brand).filter(Boolean);
  }

  /**
   * Get Price Ranges
   */
  async getPriceRanges() {
    const ranges = await Product.findAll({
      where: { isActive: true },
      attributes: [
        [sequelize.fn('MIN', sequelize.col('price')), 'minPrice'],
        [sequelize.fn('MAX', sequelize.col('price')), 'maxPrice']
      ],
      raw: true
    });

    const minPrice = parseFloat(ranges[0]?.minPrice || 0);
    const maxPrice = parseFloat(ranges[0]?.maxPrice || 1000);

    return {
      minPrice,
      maxPrice,
      ranges: [
        { label: 'Under $25', min: 0, max: 25 },
        { label: '$25 - $50', min: 25, max: 50 },
        { label: '$50 - $100', min: 50, max: 100 },
        { label: '$100 - $500', min: 100, max: 500 },
        { label: '$500+', min: 500, max: Infinity }
      ]
    };
  }

  /**
   * Get Available Tags
   */
  async getAvailableTags() {
    const tags = await Product.findAll({
      where: { isActive: true },
      attributes: [
        [sequelize.fn('DISTINCT', sequelize.fn('UNNEST', sequelize.col('tags'))), 'tag']
      ],
      where: {
        tags: { [Op.ne]: null }
      },
      order: [['tags', 'ASC']],
      raw: true
    });

    return tags.map(t => t.tag).filter(Boolean);
  }

  /**
   * Get Product Suggestions
   */
  async getProductSuggestions(query) {
    const products = await Product.findAll({
      where: {
        isActive: true,
        [Op.or]: [
          { name: { [Op.iLike]: `${query}%` } },
          { brand: { [Op.iLike]: `${query}%` } }
        ]
      },
      attributes: ['id', 'name', 'brand'],
      limit: 5,
      order: [['name', 'ASC']]
    });

    return products;
  }

  /**
   * Get Category Suggestions
   */
  async getCategorySuggestions(query) {
    const categories = await Category.findAll({
      where: {
        isActive: true,
        name: { [Op.iLike]: `%${query}%` }
      },
      attributes: ['id', 'name', 'slug'],
      limit: 5,
      order: [['name', 'ASC']]
    });

    return categories;
  }

  /**
   * Get Brand Suggestions
   */
  async getBrandSuggestions(query) {
    const brands = await Product.findAll({
      where: {
        isActive: true,
        brand: { [Op.iLike]: `%${query}%` }
      },
      attributes: [
        [sequelize.fn('DISTINCT', sequelize.col('brand')), 'brand']
      ],
      limit: 5,
      order: [['brand', 'ASC']],
      raw: true
    });

    return brands.map(b => b.brand).filter(Boolean);
  }

  /**
   * Get Popular Suggestions
   */
  async getPopularSuggestions(query) {
    const popularSearches = await ProductSearch.findAll({
      where: {
        query: { [Op.iLike]: `%${query}%` }
      },
      attributes: [
        'query',
        [sequelize.fn('COUNT', sequelize.col('id')), 'count']
      ],
      group: ['query'],
      order: [[sequelize.fn('COUNT', sequelize.col('id')), 'DESC']],
      limit: 5,
      raw: true
    });

    return popularSearches.map(s => ({
      query: s.query,
      count: parseInt(s.count)
    }));
  }

  /**
   * Get Search Filters
   */
  async getSearchFilters(query) {
    // This would return available filters for the search query
    return {
      categories: await this.getAvailableCategories(),
      brands: await this.getAvailableBrands(),
      priceRanges: await this.getPriceRanges()
    };
  }

  /**
   * Calculate Relevance Score
   */
  calculateRelevanceScore(product, query) {
    let score = 0;
    const queryLower = query.toLowerCase();

    // Name match gets highest score
    if (product.name.toLowerCase().includes(queryLower)) {
      score += 10;
    }

    // Brand match
    if (product.brand?.toLowerCase().includes(queryLower)) {
      score += 5;
    }

    // Category match
    if (product.category?.name.toLowerCase().includes(queryLower)) {
      score += 3;
    }

    // Popularity bonus
    score += Math.min(product.popularityScore || 0, 2);

    return score;
  }

  /**
   * Record Product View
   */
  async recordProductView(productId, userId, sessionId, ipAddress, userAgent) {
    try {
      await ProductView.create({
        productId,
        userId,
        sessionId,
        ipAddress,
        userAgent
      });

      // Update product view count
      await Product.increment('viewCount', {
        where: { id: productId }
      });

    } catch (error) {
      logger.error('Record product view error:', error);
    }
  }

  /**
   * Check User Purchased Product
   */
  async checkUserPurchasedProduct(userId, productId) {
    const purchase = await OrderItem.findOne({
      include: [{
        model: Order,
        where: {
          userId,
          status: { [Op.in]: ['delivered', 'completed'] }
        },
        attributes: []
      }],
      where: { productId }
    });

    return !!purchase;
  }

  /**
   * Clear Product Caches
   */
  async clearProductCaches(productId = null) {
    try {
      if (productId) {
        // Clear specific product cache
        await deleteCache(`product:${productId}:*`);
      }

      // Clear product list caches
      await deleteCache('products:*');
      await deleteCache('search:*');

    } catch (error) {
      logger.error('Clear product caches error:', error);
    }
  }

  /**
   * Send Low Stock Notification
   */
  async sendLowStockNotification(product, currentStock) {
    try {
      if (product.vendorId) {
        await Notification.create({
          userId: product.vendorId,
          type: 'low_stock',
          title: 'Low Stock Alert',
          message: `Product "${product.name}" is running low on stock (${currentStock} remaining)`,
          data: {
            productId: product.id,
            productName: product.name,
            currentStock,
            minStockLevel: product.minStockLevel
          }
        });
      }
    } catch (error) {
      logger.error('Send low stock notification error:', error);
    }
  }

  /**
   * Get Product View Analytics
   */
  async getProductViewAnalytics(productId, timeframe) {
    // Implementation for view analytics
    return {
      totalViews: 0,
      uniqueViews: 0,
      averageTimeOnPage: 0,
      bounceRate: 0
    };
  }

  /**
   * Get Product Sales Analytics
   */
  async getProductSalesAnalytics(productId, timeframe) {
    // Implementation for sales analytics
    return {
      totalSales: 0,
      totalRevenue: 0,
      averageOrderValue: 0,
      conversionRate: 0
    };
  }

  /**
   * Get Product Conversion Analytics
   */
  async getProductConversionAnalytics(productId, timeframe) {
    // Implementation for conversion analytics
    return {
      cartAddRate: 0,
      wishlistAddRate: 0,
      purchaseRate: 0,
      abandonmentRate: 0
    };
  }

  /**
   * Track Product Event
   */
  async trackProductEvent(productId, event, data = {}) {
    try {
      // This would integrate with your analytics service
      logger.info(`Product event: ${event}`, { productId, ...data });

    } catch (error) {
      logger.error('Track product event error:', error);
    }
  }
}

module.exports = new ProductController();

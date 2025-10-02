const { Category, Product, Vendor, CategoryImage, CategoryBanner, CategorySEO, CategoryFilter, CategoryAttribute, CategoryPromotion, CategoryAnalytics, Notification } = require('../models');
const { sequelize, Op } = require('../config/database');
const { v4: uuidv4 } = require('uuid');
const logger = require('../config/logger');

class CategoryController {
  // ========================================
  // CATEGORY MANAGEMENT
  // ========================================

  /**
   * Get Category Tree
   * GET /api/v1/categories/tree
   */
  async getCategoryTree(req, res) {
    try {
      const { includeInactive = false } = req.query;

      // Build cache key
      const cacheKey = `category_tree:${includeInactive}`;

      // Check cache first
      const cachedTree = await getCache(cacheKey);
      if (cachedTree && process.env.NODE_ENV === 'production') {
        return res.status(200).json({
          success: true,
          data: cachedTree,
          fromCache: true
        });
      }

      // Get category tree
      const tree = await Category.getCategoryTree(includeInactive === 'true');

      // Cache results
      await setCache(cacheKey, tree, 3600); // Cache for 1 hour

      res.status(200).json({
        success: true,
        data: {
          tree,
          totalCategories: tree.length
        },
        fromCache: false
      });

    } catch (error) {
      logger.error('Get category tree error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve category tree. Please try again.'
      });
    }
  }

  /**
   * Get All Categories
   * GET /api/v1/categories
   */
  async getAllCategories(req, res) {
    try {
      const {
        page = 1,
        limit = 20,
        parent,
        featured,
        sortBy = 'sortOrder',
        sortOrder = 'ASC'
      } = req.query;

      // Build where clause
      const whereClause = { isActive: true };

      if (parent !== undefined) {
        whereClause.parentId = parent || null;
      }

      if (featured === 'true') {
        whereClause.isFeatured = true;
      }

      // Get categories
      const categories = await Category.findAndCountAll({
        where: whereClause,
        include: [
          {
            model: Category,
            as: 'parent',
            attributes: ['id', 'name']
          },
          {
            model: CategoryImage,
            as: 'images',
            where: { isPrimary: true },
            required: false
          }
        ],
        order: [[sortBy, sortOrder]],
        limit: parseInt(limit),
        offset: (page - 1) * parseInt(limit)
      });

      res.status(200).json({
        success: true,
        data: {
          categories: categories.rows,
          total: categories.count,
          page: parseInt(page),
          limit: parseInt(limit),
          totalPages: Math.ceil(categories.count / limit)
        }
      });

    } catch (error) {
      logger.error('Get all categories error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve categories. Please try again.'
      });
    }
  }

  /**
   * Get Category by ID
   * GET /api/v1/categories/:id
   */
  async getCategoryById(req, res) {
    try {
      const { id } = req.params;

      // Build cache key
      const cacheKey = `category:${id}`;

      // Check cache first
      const cachedCategory = await getCache(cacheKey);
      if (cachedCategory && process.env.NODE_ENV === 'production') {
        return res.status(200).json({
          success: true,
          data: { category: cachedCategory },
          fromCache: true
        });
      }

      // Get category with full details
      const category = await Category.findByPk(id, {
        include: [
          {
            model: Category,
            as: 'parent',
            attributes: ['id', 'name', 'slug']
          },
          {
            model: Category,
            as: 'children',
            attributes: ['id', 'name', 'slug', 'productCount'],
            where: { isActive: true },
            required: false
          },
          {
            model: CategoryImage,
            as: 'images',
            order: [['sortOrder', 'ASC']]
          },
          {
            model: CategoryBanner,
            as: 'banners'
          },
          {
            model: CategorySEO,
            as: 'seo'
          }
        ]
      });

      if (!category) {
        return res.status(404).json({
          success: false,
          error: 'Category not found'
        });
      }

      // Get category products
      const products = await category.getProducts({
        page: 1,
        limit: 12,
        sortBy: 'popularityScore',
        sortOrder: 'DESC'
      });

      // Get category statistics
      const statistics = await category.getStatistics('30d');

      // Get breadcrumb
      const breadcrumb = await Category.getCategoryPath(id);

      // Format category data
      const categoryData = {
        ...category.toJSON(),
        products: products.products.slice(0, 12), // Featured products
        statistics,
        breadcrumb,
        totalProducts: products.total
      };

      // Cache category data
      await setCache(cacheKey, categoryData, 3600); // Cache for 1 hour

      res.status(200).json({
        success: true,
        data: { category: categoryData },
        fromCache: false
      });

    } catch (error) {
      logger.error('Get category by ID error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve category. Please try again.'
      });
    }
  }

  /**
   * Create Category
   * POST /api/v1/categories
   */
  async createCategory(req, res) {
    const transaction = await sequelize.transaction();

    try {
      const {
        name,
        description,
        shortDescription,
        parentId,
        sortOrder = 0,
        icon,
        image,
        banner,
        isActive = true,
        isFeatured = false,
        isMenuItem = true,
        seoTitle,
        seoDescription,
        seoKeywords,
        metadata
      } = req.body;
      const { userId } = req.user;

      // Validate required fields
      if (!name) {
        await transaction.rollback();
        return res.status(400).json({
          success: false,
          error: 'Category name is required'
        });
      }

      // Check if category name already exists
      const existingCategory = await Category.findOne({
        where: { name },
        transaction
      });

      if (existingCategory) {
        await transaction.rollback();
        return res.status(409).json({
          success: false,
          error: 'Category name already exists'
        });
      }

      // Create category
      const category = await Category.create({
        name,
        description,
        shortDescription,
        parentId,
        sortOrder,
        icon,
        image,
        banner,
        isActive,
        isFeatured,
        isMenuItem,
        seoTitle,
        seoDescription,
        seoKeywords,
        metadata
      }, { transaction });

      // Create category images if provided
      if (image) {
        await CategoryImage.create({
          categoryId: category.id,
          url: image,
          alt: `${category.name} category image`,
          isPrimary: true,
          sortOrder: 0,
          uploadedBy: userId
        }, { transaction });
      }

      // Create category banner if provided
      if (banner) {
        await CategoryBanner.create({
          categoryId: category.id,
          url: banner,
          alt: `${category.name} category banner`,
          isActive: true,
          uploadedBy: userId
        }, { transaction });
      }

      // Create SEO data if provided
      if (seoTitle || seoDescription) {
        await CategorySEO.create({
          categoryId: category.id,
          title: seoTitle,
          description: seoDescription,
          keywords: seoKeywords,
          metaRobots: 'index,follow',
          canonicalUrl: null,
          ogTitle: seoTitle,
          ogDescription: seoDescription,
          ogImage: image
        }, { transaction });
      }

      await transaction.commit();

      // Clear category cache
      await this.clearCategoryCaches();

      // Track category creation
      await this.trackCategoryEvent(category.id, 'category_created', {
        userId,
        name,
        parentId
      });

      res.status(201).json({
        success: true,
        message: 'Category created successfully',
        data: { category }
      });

    } catch (error) {
      await transaction.rollback();
      logger.error('Create category error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to create category. Please try again.'
      });
    }
  }

  /**
   * Update Category
   * PUT /api/v1/categories/:id
   */
  async updateCategory(req, res) {
    try {
      const { id } = req.params;
      const updateData = req.body;
      const { userId } = req.user;

      // Find category
      const category = await Category.findByPk(id);

      if (!category) {
        return res.status(404).json({
          success: false,
          error: 'Category not found'
        });
      }

      // Update category
      await category.update(updateData);

      // Clear category cache
      await this.clearCategoryCaches(id);

      // Track category update
      await this.trackCategoryEvent(id, 'category_updated', {
        userId,
        updatedFields: Object.keys(updateData)
      });

      res.status(200).json({
        success: true,
        message: 'Category updated successfully',
        data: { category }
      });

    } catch (error) {
      logger.error('Update category error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to update category. Please try again.'
      });
    }
  }

  /**
   * Delete Category
   * DELETE /api/v1/categories/:id
   */
  async deleteCategory(req, res) {
    try {
      const { id } = req.params;
      const { userId } = req.user;

      // Find category
      const category = await Category.findByPk(id);

      if (!category) {
        return res.status(404).json({
          success: false,
          error: 'Category not found'
        });
      }

      // Check if category has children
      if (await category.hasChildren()) {
        return res.status(400).json({
          success: false,
          error: 'Cannot delete category with children. Please move or delete child categories first.'
        });
      }

      // Check if category has products
      if (category.productCount > 0) {
        return res.status(400).json({
          success: false,
          error: 'Cannot delete category with products. Please move products to another category first.'
        });
      }

      // Delete category
      await category.destroy();

      // Clear category cache
      await this.clearCategoryCaches(id);

      // Track category deletion
      await this.trackCategoryEvent(id, 'category_deleted', {
        userId,
        name: category.name
      });

      res.status(200).json({
        success: true,
        message: 'Category deleted successfully'
      });

    } catch (error) {
      logger.error('Delete category error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to delete category. Please try again.'
      });
    }
  }

  /**
   * Get Category Products
   * GET /api/v1/categories/:id/products
   */
  async getCategoryProducts(req, res) {
    try {
      const { id } = req.params;
      const {
        page = 1,
        limit = 20,
        sortBy = 'popularityScore',
        sortOrder = 'DESC',
        priceMin,
        priceMax,
        rating,
        inStock,
        featured,
        onSale
      } = req.query;

      // Find category
      const category = await Category.findByPk(id);

      if (!category) {
        return res.status(404).json({
          success: false,
          error: 'Category not found'
        });
      }

      // Get products
      const products = await category.getProducts({
        page: parseInt(page),
        limit: parseInt(limit),
        sortBy,
        sortOrder,
        priceMin: priceMin ? parseFloat(priceMin) : null,
        priceMax: priceMax ? parseFloat(priceMax) : null,
        rating: rating ? parseInt(rating) : null,
        inStock: inStock === 'true',
        featured: featured === 'true',
        onSale: onSale === 'true'
      });

      res.status(200).json({
        success: true,
        data: {
          products: products.products,
          total: products.total,
          page: products.page,
          limit: products.limit,
          totalPages: products.totalPages,
          category: {
            id: category.id,
            name: category.name,
            slug: category.slug
          }
        }
      });

    } catch (error) {
      logger.error('Get category products error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve category products. Please try again.'
      });
    }
  }

  /**
   * Get Popular Categories
   * GET /api/v1/categories/popular
   */
  async getPopularCategories(req, res) {
    try {
      const { limit = 10 } = req.query;

      // Build cache key
      const cacheKey = `popular_categories:${limit}`;

      // Check cache first
      const cachedCategories = await getCache(cacheKey);
      if (cachedCategories && process.env.NODE_ENV === 'production') {
        return res.status(200).json({
          success: true,
          data: cachedCategories,
          fromCache: true
        });
      }

      // Get popular categories
      const categories = await Category.getPopularCategories(parseInt(limit));

      // Cache results
      await setCache(cacheKey, categories, 1800); // Cache for 30 minutes

      res.status(200).json({
        success: true,
        data: {
          categories,
          limit: parseInt(limit)
        },
        fromCache: false
      });

    } catch (error) {
      logger.error('Get popular categories error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve popular categories. Please try again.'
      });
    }
  }

  /**
   * Search Categories
   * GET /api/v1/categories/search
   */
  async searchCategories(req, res) {
    try {
      const { q: query, limit = 20 } = req.query;

      if (!query || query.length < 2) {
        return res.status(400).json({
          success: false,
          error: 'Query must be at least 2 characters'
        });
      }

      // Build cache key
      const cacheKey = `category_search:${query}:${limit}`;

      // Check cache first
      const cachedResults = await getCache(cacheKey);
      if (cachedResults && process.env.NODE_ENV === 'production') {
        return res.status(200).json({
          success: true,
          data: cachedResults,
          fromCache: true
        });
      }

      // Search categories
      const categories = await Category.searchCategories(query, parseInt(limit));

      // Cache results
      await setCache(cacheKey, categories, 3600); // Cache for 1 hour

      res.status(200).json({
        success: true,
        data: {
          categories,
          query,
          limit: parseInt(limit)
        },
        fromCache: false
      });

    } catch (error) {
      logger.error('Search categories error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to search categories. Please try again.'
      });
    }
  }

  /**
   * Get Category Analytics
   * GET /api/v1/categories/:id/analytics
   */
  async getCategoryAnalytics(req, res) {
    try {
      const { id } = req.params;
      const { timeframe = '30d' } = req.query;

      // Find category
      const category = await Category.findByPk(id);

      if (!category) {
        return res.status(404).json({
          success: false,
          error: 'Category not found'
        });
      }

      // Get analytics data
      const statistics = await category.getStatistics(timeframe);

      // Get top products in category
      const topProducts = await Product.findAll({
        where: {
          categoryId: { [Op.in]: await category.getChildIds(id) },
          isActive: true
        },
        attributes: [
          'id',
          'name',
          'price',
          'popularityScore',
          'averageRating',
          'reviewCount'
        ],
        order: [['popularityScore', 'DESC']],
        limit: 10
      });

      // Get category trends
      const trends = await this.getCategoryTrends(id, timeframe);

      res.status(200).json({
        success: true,
        data: {
          statistics,
          topProducts,
          trends,
          timeframe
        }
      });

    } catch (error) {
      logger.error('Get category analytics error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve category analytics. Please try again.'
      });
    }
  }

  /**
   * Get Category Insights
   * GET /api/v1/categories/:id/insights
   */
  async getCategoryInsights(req, res) {
    try {
      const { id } = req.params;

      // Find category
      const category = await Category.findByPk(id);

      if (!category) {
        return res.status(404).json({
          success: false,
          error: 'Category not found'
        });
      }

      // Get category insights
      const insights = {
        performance: await this.getCategoryPerformance(id),
        competition: await this.getCategoryCompetition(id),
        opportunities: await this.getCategoryOpportunities(id),
        recommendations: await this.getCategoryRecommendations(id)
      };

      res.status(200).json({
        success: true,
        data: { insights }
      });

    } catch (error) {
      logger.error('Get category insights error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve category insights. Please try again.'
      });
    }
  }

  /**
   * Create Category Promotion
   * POST /api/v1/categories/:id/promotions
   */
  async createCategoryPromotion(req, res) {
    try {
      const { id } = req.params;
      const {
        name,
        description,
        type,
        value,
        startDate,
        endDate,
        isActive = true,
        conditions,
        metadata
      } = req.body;
      const { userId } = req.user;

      // Find category
      const category = await Category.findByPk(id);

      if (!category) {
        return res.status(404).json({
          success: false,
          error: 'Category not found'
        });
      }

      // Create promotion
      const promotion = await CategoryPromotion.create({
        categoryId: id,
        name,
        description,
        type,
        value,
        startDate,
        endDate,
        isActive,
        conditions,
        metadata,
        createdBy: userId
      });

      // Track promotion creation
      await this.trackCategoryEvent(id, 'promotion_created', {
        userId,
        promotionId: promotion.id,
        type,
        value
      });

      res.status(201).json({
        success: true,
        message: 'Category promotion created successfully',
        data: { promotion }
      });

    } catch (error) {
      logger.error('Create category promotion error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to create category promotion. Please try again.'
      });
    }
  }

  /**
   * Get Category Promotions
   * GET /api/v1/categories/:id/promotions
   */
  async getCategoryPromotions(req, res) {
    try {
      const { id } = req.params;
      const { activeOnly = false } = req.query;

      // Find category
      const category = await Category.findByPk(id);

      if (!category) {
        return res.status(404).json({
          success: false,
          error: 'Category not found'
        });
      }

      // Build where clause
      const whereClause = { categoryId: id };

      if (activeOnly === 'true') {
        whereClause.isActive = true;
        whereClause.startDate = { [Op.lte]: new Date() };
        whereClause.endDate = { [Op.gte]: new Date() };
      }

      // Get promotions
      const promotions = await CategoryPromotion.findAll({
        where: whereClause,
        order: [['createdAt', 'DESC']]
      });

      res.status(200).json({
        success: true,
        data: {
          promotions,
          category: {
            id: category.id,
            name: category.name
          }
        }
      });

    } catch (error) {
      logger.error('Get category promotions error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve category promotions. Please try again.'
      });
    }
  }

  /**
   * Get Category Performance
   */
  async getCategoryPerformance(categoryId) {
    // Get performance metrics for the category
    const performance = {
      totalProducts: 0,
      totalViews: 0,
      totalSales: 0,
      averageRating: 0,
      conversionRate: 0,
      growthRate: 0
    };

    // This would be implemented with actual analytics queries
    return performance;
  }

  /**
   * Get Category Competition
   */
  async getCategoryCompetition(categoryId) {
    // Get competitive analysis for the category
    const competition = {
      marketShare: 0,
      competitors: [],
      priceComparison: {},
      featureComparison: {}
    };

    // This would be implemented with market analysis
    return competition;
  }

  /**
   * Get Category Opportunities
   */
  async getCategoryOpportunities(categoryId) {
    // Get growth opportunities for the category
    const opportunities = {
      trendingProducts: [],
      emergingBrands: [],
      priceGaps: [],
      featureGaps: []
    };

    // This would be implemented with market research
    return opportunities;
  }

  /**
   * Get Category Recommendations
   */
  async getCategoryRecommendations(categoryId) {
    // Get AI-powered recommendations for the category
    const recommendations = {
      productSuggestions: [],
      pricingStrategy: {},
      marketingIdeas: [],
      optimizationTips: []
    };

    // This would be implemented with ML models
    return recommendations;
  }

  /**
   * Get Category Trends
   */
  async getCategoryTrends(categoryId, timeframe) {
    // Get trending data for the category
    const trends = {
      viewTrends: [],
      salesTrends: [],
      priceTrends: [],
      searchTrends: []
    };

    // This would be implemented with trend analysis
    return trends;
  }

  /**
   * Clear Category Caches
   */
  async clearCategoryCaches(categoryId = null) {
    try {
      if (categoryId) {
        await deleteCache(`category:${categoryId}`);
      }

      await deleteCache('category_tree:*');
      await deleteCache('popular_categories:*');
      await deleteCache('category_search:*');

    } catch (error) {
      logger.error('Clear category caches error:', error);
    }
  }

  /**
   * Track Category Event
   */
  async trackCategoryEvent(categoryId, event, data = {}) {
    try {
      await CategoryAnalytics.create({
        categoryId,
        event,
        data,
        createdAt: new Date()
      });

    } catch (error) {
      logger.error('Track category event error:', error);
    }
  }
}

module.exports = new CategoryController();

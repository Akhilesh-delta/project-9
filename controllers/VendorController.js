const { Vendor, User, Product, Order, VendorPayout, VendorCommission, VendorReview, VendorAnalytics, Notification, AdminLog } = require('../models');
const { sequelize, Op } = require('../config/database');
const { v4: uuidv4 } = require('uuid');
const cloudinary = require('../config/cloudinary');
const { setCache, getCache, deleteCache } = require('../config/redis');
const logger = require('../config/logger');

class VendorController {
  // ========================================
  // VENDOR PROFILE MANAGEMENT
  // ========================================

  /**
   * Get Vendor Profile
   * GET /api/v1/vendors/profile
   */
  async getProfile(req, res) {
    try {
      const { userId } = req.user;

      // Get vendor profile
      const vendor = await Vendor.findOne({
        where: { userId },
        include: [
          {
            model: User,
            as: 'owner',
            attributes: ['id', 'firstName', 'lastName', 'email', 'avatar']
          },
          {
            model: Product,
            as: 'products',
            where: { isActive: true },
            required: false,
            limit: 5
          }
        ]
      });

      if (!vendor) {
        return res.status(404).json({
          success: false,
          error: 'Vendor profile not found'
        });
      }

      // Get dashboard data
      const dashboardData = await vendor.getDashboardData();

      res.status(200).json({
        success: true,
        data: {
          vendor,
          dashboard: dashboardData
        }
      });

    } catch (error) {
      logger.error('Get vendor profile error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve vendor profile. Please try again.'
      });
    }
  }

  /**
   * Update Vendor Profile
   * PUT /api/v1/vendors/profile
   */
  async updateProfile(req, res) {
    try {
      const { userId } = req.user;
      const updateData = req.body;

      // Find vendor
      const vendor = await Vendor.findOne({
        where: { userId }
      });

      if (!vendor) {
        return res.status(404).json({
          success: false,
          error: 'Vendor profile not found'
        });
      }

      // Update vendor
      await vendor.update(updateData);

      // Clear cache
      await deleteCache(`vendor:${vendor.id}`);

      res.status(200).json({
        success: true,
        message: 'Vendor profile updated successfully',
        data: { vendor }
      });

    } catch (error) {
      logger.error('Update vendor profile error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to update vendor profile. Please try again.'
      });
    }
  }

  // ========================================
  // VENDOR STORE MANAGEMENT
  // ========================================

  /**
   * Get Vendor Products
   * GET /api/v1/vendors/products
   */
  async getProducts(req, res) {
    try {
      const { userId } = req.user;
      const {
        page = 1,
        limit = 20,
        status = 'active',
        category,
        search
      } = req.query;

      // Get vendor
      const vendor = await Vendor.findOne({
        where: { userId }
      });

      if (!vendor) {
        return res.status(404).json({
          success: false,
          error: 'Vendor profile not found'
        });
      }

      // Build where clause
      const whereClause = { vendorId: vendor.id };

      if (status === 'active') {
        whereClause.isActive = true;
      } else if (status === 'inactive') {
        whereClause.isActive = false;
      }

      if (category) {
        whereClause.categoryId = category;
      }

      if (search) {
        whereClause[Op.or] = [
          { name: { [Op.iLike]: `%${search}%` } },
          { sku: { [Op.iLike]: `%${search}%` } }
        ];
      }

      // Get products
      const products = await Product.findAndCountAll({
        where: whereClause,
        include: [{
          model: Category,
          as: 'category'
        }],
        order: [['createdAt', 'DESC']],
        limit: parseInt(limit),
        offset: (page - 1) * parseInt(limit)
      });

      res.status(200).json({
        success: true,
        data: {
          products: products.rows,
          total: products.count,
          page: parseInt(page),
          limit: parseInt(limit),
          totalPages: Math.ceil(products.count / limit)
        }
      });

    } catch (error) {
      logger.error('Get vendor products error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve products. Please try again.'
      });
    }
  }

  /**
   * Get Vendor Orders
   * GET /api/v1/vendors/orders
   */
  async getOrders(req, res) {
    try {
      const { userId } = req.user;
      const {
        page = 1,
        limit = 20,
        status,
        startDate,
        endDate
      } = req.query;

      // Get vendor
      const vendor = await Vendor.findOne({
        where: { userId }
      });

      if (!vendor) {
        return res.status(404).json({
          success: false,
          error: 'Vendor profile not found'
        });
      }

      // Build where clause
      const whereClause = { vendorId: vendor.id };

      if (status) {
        whereClause.status = status;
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
            model: User,
            as: 'customer',
            attributes: ['id', 'firstName', 'lastName', 'email']
          },
          {
            model: OrderItem,
            as: 'items',
            include: ['product']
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
      logger.error('Get vendor orders error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve orders. Please try again.'
      });
    }
  }

  /**
   * Update Order Status
   * PUT /api/v1/vendors/orders/:id/status
   */
  async updateOrderStatus(req, res) {
    try {
      const { id } = req.params;
      const { status, notes } = req.body;
      const { userId } = req.user;

      // Get vendor
      const vendor = await Vendor.findOne({
        where: { userId }
      });

      if (!vendor) {
        return res.status(404).json({
          success: false,
          error: 'Vendor profile not found'
        });
      }

      // Update order status
      const order = await vendor.updateOrderStatus(id, status, notes);

      res.status(200).json({
        success: true,
        message: 'Order status updated successfully',
        data: { order }
      });

    } catch (error) {
      logger.error('Update order status error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to update order status. Please try again.'
      });
    }
  }

  // ========================================
  // VENDOR ANALYTICS
  // ========================================

  /**
   * Get Vendor Analytics
   * GET /api/v1/vendors/analytics
   */
  async getAnalytics(req, res) {
    try {
      const { userId } = req.user;
      const { timeframe = '30d' } = req.query;

      // Get vendor
      const vendor = await Vendor.findOne({
        where: { userId }
      });

      if (!vendor) {
        return res.status(404).json({
          success: false,
          error: 'Vendor profile not found'
        });
      }

      // Get analytics data
      const stats = await vendor.getStoreStats(timeframe);
      const topProducts = await vendor.getTopSellingProducts(10);
      const earnings = await vendor.getEarningsByPeriod(
        new Date(Date.now() - 30 * 24 * 60 * 60 * 1000),
        new Date()
      );

      res.status(200).json({
        success: true,
        data: {
          stats,
          topProducts,
          earnings,
          timeframe
        }
      });

    } catch (error) {
      logger.error('Get vendor analytics error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve analytics. Please try again.'
      });
    }
  }

  // ========================================
  // VENDOR PAYOUTS
  // ========================================

  /**
   * Get Vendor Payouts
   * GET /api/v1/vendors/payouts
   */
  async getPayouts(req, res) {
    try {
      const { userId } = req.user;
      const { page = 1, limit = 20, status } = req.query;

      // Get vendor
      const vendor = await Vendor.findOne({
        where: { userId }
      });

      if (!vendor) {
        return res.status(404).json({
          success: false,
          error: 'Vendor profile not found'
        });
      }

      // Build where clause
      const whereClause = { vendorId: vendor.id };

      if (status) {
        whereClause.status = status;
      }

      // Get payouts
      const payouts = await VendorPayout.findAndCountAll({
        where: whereClause,
        order: [['createdAt', 'DESC']],
        limit: parseInt(limit),
        offset: (page - 1) * parseInt(limit)
      });

      res.status(200).json({
        success: true,
        data: {
          payouts: payouts.rows,
          total: payouts.count,
          page: parseInt(page),
          limit: parseInt(limit),
          totalPages: Math.ceil(payouts.count / limit),
          availableBalance: vendor.getAvailableBalance()
        }
      });

    } catch (error) {
      logger.error('Get vendor payouts error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve payouts. Please try again.'
      });
    }
  }

  /**
   * Request Payout
   * POST /api/v1/vendors/payouts
   */
  async requestPayout(req, res) {
    try {
      const { userId } = req.user;
      const { amount, payoutMethodId } = req.body;

      // Get vendor
      const vendor = await Vendor.findOne({
        where: { userId }
      });

      if (!vendor) {
        return res.status(404).json({
          success: false,
          error: 'Vendor profile not found'
        });
      }

      // Request payout
      const payout = await vendor.requestPayout(amount, payoutMethodId);

      res.status(201).json({
        success: true,
        message: 'Payout request submitted successfully',
        data: { payout }
      });

    } catch (error) {
      logger.error('Request payout error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to request payout. Please try again.'
      });
    }
  }

  // ========================================
  // VENDOR REVIEWS
  // ========================================

  /**
   * Get Vendor Reviews
   * GET /api/v1/vendors/reviews
   */
  async getReviews(req, res) {
    try {
      const { userId } = req.user;
      const { page = 1, limit = 20, rating } = req.query;

      // Get vendor
      const vendor = await Vendor.findOne({
        where: { userId }
      });

      if (!vendor) {
        return res.status(404).json({
          success: false,
          error: 'Vendor profile not found'
        });
      }

      // Build where clause
      const whereClause = { vendorId: vendor.id };

      if (rating) {
        whereClause.rating = rating;
      }

      // Get reviews
      const reviews = await VendorReview.findAndCountAll({
        where: whereClause,
        include: [{
          model: User,
          as: 'reviewer',
          attributes: ['id', 'firstName', 'lastName', 'avatar']
        }],
        order: [['createdAt', 'DESC']],
        limit: parseInt(limit),
        offset: (page - 1) * parseInt(limit)
      });

      res.status(200).json({
        success: true,
        data: {
          reviews: reviews.rows,
          total: reviews.count,
          page: parseInt(page),
          limit: parseInt(limit),
          totalPages: Math.ceil(reviews.count / limit),
          averageRating: vendor.rating,
          totalReviews: vendor.reviewCount
        }
      });

    } catch (error) {
      logger.error('Get vendor reviews error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve reviews. Please try again.'
      });
    }
  }

  /**
   * Respond to Review
   * POST /api/v1/vendors/reviews/:id/respond
   */
  async respondToReview(req, res) {
    try {
      const { id } = req.params;
      const { content } = req.body;
      const { userId } = req.user;

      // Get vendor
      const vendor = await Vendor.findOne({
        where: { userId }
      });

      if (!vendor) {
        return res.status(404).json({
          success: false,
          error: 'Vendor profile not found'
        });
      }

      // Find review
      const review = await VendorReview.findByPk(id);

      if (!review) {
        return res.status(404).json({
          success: false,
          error: 'Review not found'
        });
      }

      // Add response
      const response = await review.addResponse(vendor.id, content);

      res.status(201).json({
        success: true,
        message: 'Response added successfully',
        data: { response }
      });

    } catch (error) {
      logger.error('Respond to review error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to add response. Please try again.'
      });
    }
  }
}

module.exports = new VendorController();

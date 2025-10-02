const { Review, User, Product, Vendor, ReviewImage, ReviewVideo, ReviewVote, ReviewReport, ReviewResponse, ReviewModeration, Notification } = require('../models');
const { sequelize, Op } = require('../config/database');
const { v4: uuidv4 } = require('uuid');
const logger = require('../config/logger');

class ReviewController {
  // ========================================
  // REVIEW MANAGEMENT
  // ========================================

  /**
   * Get Product Reviews
   * GET /api/v1/reviews/product/:productId
   */
  async getProductReviews(req, res) {
    try {
      const { productId } = req.params;
      const {
        page = 1,
        limit = 10,
        rating,
        verified = false,
        sortBy = 'createdAt',
        sortOrder = 'DESC',
        includeImages = false,
        includeVideos = false
      } = req.query;

      // Find product
      const product = await Product.findByPk(productId);

      if (!product) {
        return res.status(404).json({
          success: false,
          error: 'Product not found'
        });
      }

      // Build where clause
      const whereClause = {
        productId,
        status: 'approved',
        isActive: true
      };

      if (rating) {
        whereClause.rating = parseInt(rating);
      }

      if (verified === 'true') {
        whereClause.isVerifiedPurchase = true;
      }

      // Build include clause
      const include = [
        {
          model: User,
          as: 'reviewer',
          attributes: ['id', 'firstName', 'lastName', 'avatar', 'createdAt']
        }
      ];

      if (includeImages === 'true') {
        include.push({
          model: ReviewImage,
          as: 'images',
          attributes: ['id', 'url', 'alt']
        });
      }

      if (includeVideos === 'true') {
        include.push({
          model: ReviewVideo,
          as: 'videos',
          attributes: ['id', 'url', 'thumbnail', 'duration']
        });
      }

      // Get reviews
      const reviews = await Review.findAndCountAll({
        where: whereClause,
        include,
        attributes: {
          include: [
            [
              sequelize.fn('COUNT', sequelize.fn('DISTINCT', sequelize.col('votes.id'))),
              'helpfulCount'
            ]
          ]
        },
        group: ['Review.id', 'reviewer.id'],
        order: [[sortBy, sortOrder]],
        limit: parseInt(limit),
        offset: (page - 1) * parseInt(limit),
        subQuery: false
      });

      // Get rating distribution
      const ratingDistribution = await Review.findAll({
        where: { productId, status: 'approved', isActive: true },
        attributes: [
          'rating',
          [sequelize.fn('COUNT', sequelize.col('id')), 'count']
        ],
        group: ['rating'],
        order: [['rating', 'DESC']],
        raw: true
      });

      const distribution = {};
      for (let i = 1; i <= 5; i++) {
        distribution[i] = 0;
      }
      ratingDistribution.forEach(item => {
        distribution[item.rating] = parseInt(item.count);
      });

      res.status(200).json({
        success: true,
        data: {
          reviews: reviews.rows,
          total: reviews.count.length,
          page: parseInt(page),
          limit: parseInt(limit),
          totalPages: Math.ceil(reviews.count.length / limit),
          ratingDistribution: distribution,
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
   * Get User Reviews
   * GET /api/v1/reviews/user
   */
  async getUserReviews(req, res) {
    try {
      const { userId } = req.user;
      const {
        page = 1,
        limit = 10,
        status,
        rating,
        productId
      } = req.query;

      // Build where clause
      const whereClause = { userId };

      if (status) {
        whereClause.status = status;
      }

      if (rating) {
        whereClause.rating = parseInt(rating);
      }

      if (productId) {
        whereClause.productId = productId;
      }

      // Get reviews
      const reviews = await Review.findAndCountAll({
        where: whereClause,
        include: [
          {
            model: Product,
            as: 'product',
            include: ['vendor']
          },
          {
            model: ReviewImage,
            as: 'images'
          },
          {
            model: ReviewVideo,
            as: 'videos'
          }
        ],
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
          totalPages: Math.ceil(reviews.count / limit)
        }
      });

    } catch (error) {
      logger.error('Get user reviews error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve your reviews. Please try again.'
      });
    }
  }

  /**
   * Create Review
   * POST /api/v1/reviews
   */
  async createReview(req, res) {
    const transaction = await sequelize.transaction();

    try {
      const {
        productId,
        orderId,
        rating,
        title,
        content,
        pros,
        cons,
        isRecommended = true,
        images = [],
        videos = []
      } = req.body;
      const { userId } = req.user;

      // Validate required fields
      if (!productId || !rating || !title || !content) {
        await transaction.rollback();
        return res.status(400).json({
          success: false,
          error: 'Product ID, rating, title, and content are required'
        });
      }

      // Validate rating
      if (rating < 1 || rating > 5) {
        await transaction.rollback();
        return res.status(400).json({
          success: false,
          error: 'Rating must be between 1 and 5'
        });
      }

      // Find product
      const product = await Product.findByPk(productId, { transaction });

      if (!product) {
        await transaction.rollback();
        return res.status(404).json({
          success: false,
          error: 'Product not found'
        });
      }

      // Check if user already reviewed this product
      const existingReview = await Review.findOne({
        where: { productId, userId },
        transaction
      });

      if (existingReview) {
        await transaction.rollback();
        return res.status(409).json({
          success: false,
          error: 'You have already reviewed this product'
        });
      }

      // Check if user purchased this product (if orderId provided)
      let isVerifiedPurchase = false;
      if (orderId) {
        const orderItem = await OrderItem.findOne({
          where: { orderId, productId },
          include: [{
            model: Order,
            where: { userId },
            attributes: []
          }],
          transaction
        });

        isVerifiedPurchase = !!orderItem;
      }

      // Create review
      const review = await Review.create({
        userId,
        productId,
        orderId,
        rating,
        title,
        content,
        pros,
        cons,
        isRecommended,
        isVerifiedPurchase,
        status: 'pending' // Reviews need moderation
      }, { transaction });

      // Add review images
      for (const imageUrl of images) {
        await ReviewImage.create({
          reviewId: review.id,
          url: imageUrl,
          uploadedBy: userId
        }, { transaction });
      }

      // Add review videos
      for (const videoData of videos) {
        await ReviewVideo.create({
          reviewId: review.id,
          url: videoData.url,
          thumbnail: videoData.thumbnail,
          duration: videoData.duration,
          uploadedBy: userId
        }, { transaction });
      }

      await transaction.commit();

      // Update product average rating if approved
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
            productId,
            rating
          }
        });
      }

      // Track review submission
      await this.trackReviewEvent(review.id, 'review_submitted', {
        userId,
        productId,
        rating,
        isVerifiedPurchase
      });

      res.status(201).json({
        success: true,
        message: 'Review submitted successfully and is pending moderation',
        data: { review }
      });

    } catch (error) {
      await transaction.rollback();
      logger.error('Create review error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to submit review. Please try again.'
      });
    }
  }

  /**
   * Update Review
   * PUT /api/v1/reviews/:id
   */
  async updateReview(req, res) {
    const transaction = await sequelize.transaction();

    try {
      const { id } = req.params;
      const {
        rating,
        title,
        content,
        pros,
        cons,
        isRecommended,
        images,
        videos
      } = req.body;
      const { userId } = req.user;

      // Find review
      const review = await Review.findOne({
        where: { id, userId },
        transaction
      });

      if (!review) {
        await transaction.rollback();
        return res.status(404).json({
          success: false,
          error: 'Review not found'
        });
      }

      // Check if review can be edited
      if (!review.canEdit(userId)) {
        await transaction.rollback();
        return res.status(403).json({
          success: false,
          error: 'You cannot edit this review'
        });
      }

      // Update review
      if (rating !== undefined) review.rating = rating;
      if (title !== undefined) review.title = title;
      if (content !== undefined) review.content = content;
      if (pros !== undefined) review.pros = pros;
      if (cons !== undefined) review.cons = cons;
      if (isRecommended !== undefined) review.isRecommended = isRecommended;

      await review.save({ transaction });

      // Update images if provided
      if (images !== undefined) {
        // Remove existing images
        await ReviewImage.destroy({
          where: { reviewId: id },
          transaction
        });

        // Add new images
        for (const imageUrl of images) {
          await ReviewImage.create({
            reviewId: id,
            url: imageUrl,
            uploadedBy: userId
          }, { transaction });
        }
      }

      // Update videos if provided
      if (videos !== undefined) {
        // Remove existing videos
        await ReviewVideo.destroy({
          where: { reviewId: id },
          transaction
        });

        // Add new videos
        for (const videoData of videos) {
          await ReviewVideo.create({
            reviewId: id,
            url: videoData.url,
            thumbnail: videoData.thumbnail,
            duration: videoData.duration,
            uploadedBy: userId
          }, { transaction });
        }
      }

      await transaction.commit();

      // Update product rating if status is approved
      if (review.status === 'approved') {
        await review.product.updateAverageRating();
      }

      // Track review update
      await this.trackReviewEvent(id, 'review_updated', {
        userId,
        updatedFields: Object.keys(req.body)
      });

      res.status(200).json({
        success: true,
        message: 'Review updated successfully',
        data: { review }
      });

    } catch (error) {
      await transaction.rollback();
      logger.error('Update review error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to update review. Please try again.'
      });
    }
  }

  /**
   * Delete Review
   * DELETE /api/v1/reviews/:id
   */
  async deleteReview(req, res) {
    try {
      const { id } = req.params;
      const { userId } = req.user;

      // Find review
      const review = await Review.findOne({
        where: { id, userId }
      });

      if (!review) {
        return res.status(404).json({
          success: false,
          error: 'Review not found'
        });
      }

      // Check if review can be deleted
      if (!review.canDelete(userId)) {
        return res.status(403).json({
          success: false,
          error: 'You cannot delete this review'
        });
      }

      // Delete review
      await review.destroy();

      // Update product rating
      await review.product.updateAverageRating();

      // Track review deletion
      await this.trackReviewEvent(id, 'review_deleted', {
        userId,
        productId: review.productId
      });

      res.status(200).json({
        success: true,
        message: 'Review deleted successfully'
      });

    } catch (error) {
      logger.error('Delete review error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to delete review. Please try again.'
      });
    }
  }

  /**
   * Vote on Review (Helpful/Unhelpful)
   * POST /api/v1/reviews/:id/vote
   */
  async voteReview(req, res) {
    try {
      const { id } = req.params;
      const { isHelpful } = req.body;
      const { userId } = req.user;

      // Find review
      const review = await Review.findByPk(id);

      if (!review) {
        return res.status(404).json({
          success: false,
          error: 'Review not found'
        });
      }

      // Check if user already voted
      const existingVote = await ReviewVote.findOne({
        where: { reviewId: id, userId }
      });

      if (existingVote) {
        // Update existing vote
        existingVote.isHelpful = isHelpful;
        await existingVote.save();
      } else {
        // Create new vote
        await ReviewVote.create({
          reviewId: id,
          userId,
          isHelpful
        });
      }

      // Update review statistics
      await review.updateStatistics();

      // Track vote
      await this.trackReviewEvent(id, 'review_voted', {
        userId,
        isHelpful,
        voteType: isHelpful ? 'helpful' : 'unhelpful'
      });

      res.status(200).json({
        success: true,
        message: 'Vote recorded successfully',
        data: {
          helpfulCount: review.getHelpfulCount(),
          unhelpfulCount: review.getUnhelpfulCount()
        }
      });

    } catch (error) {
      logger.error('Vote review error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to record vote. Please try again.'
      });
    }
  }

  /**
   * Report Review
   * POST /api/v1/reviews/:id/report
   */
  async reportReview(req, res) {
    try {
      const { id } = req.params;
      const { reason, description } = req.body;
      const { userId } = req.user;

      if (!reason) {
        return res.status(400).json({
          success: false,
          error: 'Reason is required'
        });
      }

      // Find review
      const review = await Review.findByPk(id);

      if (!review) {
        return res.status(404).json({
          success: false,
          error: 'Review not found'
        });
      }

      // Check if user already reported this review
      const existingReport = await ReviewReport.findOne({
        where: { reviewId: id, reportedBy: userId }
      });

      if (existingReport) {
        return res.status(409).json({
          success: false,
          error: 'You have already reported this review'
        });
      }

      // Create report
      const report = await ReviewReport.create({
        reviewId: id,
        reportedBy: userId,
        reason,
        description,
        status: 'pending'
      });

      // Flag review for moderation
      if (review.status === 'approved') {
        review.status = 'flagged';
        await review.save();
      }

      // Track report
      await this.trackReviewEvent(id, 'review_reported', {
        userId,
        reason,
        description
      });

      res.status(201).json({
        success: true,
        message: 'Review reported successfully',
        data: { report }
      });

    } catch (error) {
      logger.error('Report review error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to report review. Please try again.'
      });
    }
  }

  /**
   * Add Response to Review
   * POST /api/v1/reviews/:id/respond
   */
  async respondToReview(req, res) {
    try {
      const { id } = req.params;
      const { content } = req.body;
      const { userId } = req.user;

      if (!content) {
        return res.status(400).json({
          success: false,
          error: 'Response content is required'
        });
      }

      // Find review
      const review = await Review.findByPk(id);

      if (!review) {
        return res.status(404).json({
          success: false,
          error: 'Review not found'
        });
      }

      // Check if user can respond (vendor or admin)
      if (review.product.vendorId !== userId && req.user.role !== 'admin') {
        return res.status(403).json({
          success: false,
          error: 'You do not have permission to respond to this review'
        });
      }

      // Add response
      const response = await ReviewResponse.create({
        reviewId: id,
        vendorId: userId,
        content
      });

      // Send notification to reviewer
      await Notification.create({
        userId: review.userId,
        type: 'review_response',
        title: 'Response to Your Review',
        message: `The vendor has responded to your review for ${review.product.name}`,
        data: {
          reviewId: id,
          responseId: response.id,
          productId: review.productId
        }
      });

      // Track response
      await this.trackReviewEvent(id, 'review_responded', {
        userId,
        responseId: response.id
      });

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

  /**
   * Moderate Review
   * PUT /api/v1/reviews/:id/moderate
   */
  async moderateReview(req, res) {
    try {
      const { id } = req.params;
      const { action, reason } = req.body;
      const { userId } = req.user;

      if (!action || !['approve', 'reject', 'flag', 'delete'].includes(action)) {
        return res.status(400).json({
          success: false,
          error: 'Valid action is required (approve, reject, flag, delete)'
        });
      }

      // Moderate review
      const review = await Review.moderateReview(id, action, userId, reason);

      // Send notification if rejected or deleted
      if (action === 'reject' || action === 'delete') {
        await Notification.create({
          userId: review.userId,
          type: 'review_moderated',
          title: 'Review Moderated',
          message: `Your review has been ${action === 'reject' ? 'rejected' : 'deleted'}${reason ? `: ${reason}` : ''}`,
          data: {
            reviewId: id,
            action,
            reason
          }
        });
      }

      // Track moderation
      await this.trackReviewEvent(id, 'review_moderated', {
        userId,
        action,
        reason,
        oldStatus: review.status,
        newStatus: action === 'approve' ? 'approved' : action === 'reject' ? 'rejected' : action === 'delete' ? 'deleted' : 'flagged'
      });

      res.status(200).json({
        success: true,
        message: 'Review moderated successfully',
        data: { review }
      });

    } catch (error) {
      logger.error('Moderate review error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to moderate review. Please try again.'
      });
    }
  }

  /**
   * Get Review Analytics
   * GET /api/v1/reviews/:id/analytics
   */
  async getReviewAnalytics(req, res) {
    try {
      const { id } = req.params;
      const { timeframe = '30d' } = req.query;

      // Find review
      const review = await Review.findByPk(id);

      if (!review) {
        return res.status(404).json({
          success: false,
          error: 'Review not found'
        });
      }

      // Get analytics data
      const analytics = {
        helpfulVotes: review.helpfulVotes,
        unhelpfulVotes: review.unhelpfulVotes,
        helpfulnessRatio: review.helpfulnessRatio,
        totalVotes: review.helpfulVotes + review.unhelpfulVotes,
        views: await this.getReviewViews(id, timeframe),
        reports: await this.getReviewReports(id),
        responses: await this.getReviewResponses(id),
        sentiment: review.getSentiment(),
        moderationHistory: await this.getModerationHistory(id)
      };

      res.status(200).json({
        success: true,
        data: {
          analytics,
          timeframe
        }
      });

    } catch (error) {
      logger.error('Get review analytics error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve review analytics. Please try again.'
      });
    }
  }

  /**
   * Get Review Statistics
   * GET /api/v1/reviews/statistics
   */
  async getReviewStatistics(req, res) {
    try {
      const { productId, vendorId, userId } = req.query;
      const { timeframe = '30d' } = req.query;

      // Build where clause
      const whereClause = {
        status: 'approved',
        isActive: true
      };

      if (productId) {
        whereClause.productId = productId;
      }

      if (vendorId) {
        whereClause.vendorId = vendorId;
      }

      if (userId) {
        whereClause.userId = userId;
      }

      // Get statistics
      const stats = await Review.findAll({
        where: whereClause,
        attributes: [
          [sequelize.fn('COUNT', sequelize.col('id')), 'totalReviews'],
          [sequelize.fn('AVG', sequelize.col('rating')), 'averageRating'],
          [sequelize.fn('SUM', sequelize.col('helpful_votes')), 'totalHelpfulVotes'],
          [sequelize.fn('SUM', sequelize.col('unhelpful_votes')), 'totalUnhelpfulVotes'],
          [sequelize.fn('COUNT', sequelize.fn('DISTINCT', sequelize.col('user_id'))), 'uniqueReviewers']
        ],
        raw: true
      });

      // Get rating distribution
      const distribution = await Review.findAll({
        where: whereClause,
        attributes: [
          'rating',
          [sequelize.fn('COUNT', sequelize.col('id')), 'count']
        ],
        group: ['rating'],
        order: [['rating', 'DESC']],
        raw: true
      });

      const ratingDistribution = {};
      for (let i = 1; i <= 5; i++) {
        ratingDistribution[i] = 0;
      }
      distribution.forEach(item => {
        ratingDistribution[item.rating] = parseInt(item.count);
      });

      res.status(200).json({
        success: true,
        data: {
          totalReviews: parseInt(stats[0]?.totalReviews || 0),
          averageRating: parseFloat(stats[0]?.averageRating || 0),
          totalHelpfulVotes: parseInt(stats[0]?.totalHelpfulVotes || 0),
          totalUnhelpfulVotes: parseInt(stats[0]?.totalUnhelpfulVotes || 0),
          uniqueReviewers: parseInt(stats[0]?.uniqueReviewers || 0),
          ratingDistribution,
          timeframe
        }
      });

    } catch (error) {
      logger.error('Get review statistics error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve review statistics. Please try again.'
      });
    }
  }

  /**
   * Get Review Insights
   * GET /api/v1/reviews/insights
   */
  async getReviewInsights(req, res) {
    try {
      const { productId, vendorId } = req.query;

      // Build where clause
      const whereClause = {
        status: 'approved',
        isActive: true
      };

      if (productId) {
        whereClause.productId = productId;
      }

      if (vendorId) {
        whereClause.vendorId = vendorId;
      }

      // Get insights
      const insights = {
        topKeywords: await this.getTopKeywords(whereClause),
        sentimentAnalysis: await this.getSentimentAnalysis(whereClause),
        purchaseVerification: await this.getPurchaseVerificationStats(whereClause),
        responseRate: await this.getResponseRate(whereClause),
        commonIssues: await this.getCommonIssues(whereClause),
        improvementAreas: await this.getImprovementAreas(whereClause)
      };

      res.status(200).json({
        success: true,
        data: { insights }
      });

    } catch (error) {
      logger.error('Get review insights error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve review insights. Please try again.'
      });
    }
  }

  /**
   * Get Top Keywords
   */
  async getTopKeywords(whereClause) {
    // Extract keywords from review content
    const reviews = await Review.findAll({
      where: whereClause,
      attributes: ['content', 'title'],
      limit: 100
    });

    const keywordCounts = {};

    reviews.forEach(review => {
      const text = `${review.title} ${review.content}`.toLowerCase();
      const words = text.match(/\b\w{4,}\b/g) || [];

      words.forEach(word => {
        if (!['this', 'that', 'with', 'from', 'they', 'them', 'their', 'there', 'where', 'when', 'what', 'which', 'have', 'been', 'were', 'would', 'could', 'should'].includes(word)) {
          keywordCounts[word] = (keywordCounts[word] || 0) + 1;
        }
      });
    });

    return Object.entries(keywordCounts)
      .sort(([,a], [,b]) => b - a)
      .slice(0, 20)
      .map(([keyword, count]) => ({ keyword, count }));
  }

  /**
   * Get Sentiment Analysis
   */
  async getSentimentAnalysis(whereClause) {
    const reviews = await Review.findAll({
      where: whereClause,
      attributes: ['rating', 'content']
    });

    const sentiment = {
      positive: 0,
      neutral: 0,
      negative: 0,
      total: reviews.length
    };

    reviews.forEach(review => {
      if (review.rating >= 4) sentiment.positive++;
      else if (review.rating <= 2) sentiment.negative++;
      else sentiment.neutral++;
    });

    return sentiment;
  }

  /**
   * Get Purchase Verification Stats
   */
  async getPurchaseVerificationStats(whereClause) {
    const stats = await Review.findAll({
      where: whereClause,
      attributes: [
        [sequelize.fn('COUNT', sequelize.fn('CASE', sequelize.literal('WHEN is_verified_purchase = true THEN 1 END')), 'verified'),
        [sequelize.fn('COUNT', sequelize.fn('CASE', sequelize.literal('WHEN is_verified_purchase = false THEN 1 END')), 'unverified']
      ],
      raw: true
    });

    const verified = parseInt(stats[0]?.verified || 0);
    const unverified = parseInt(stats[0]?.unverified || 0);

    return {
      verified,
      unverified,
      total: verified + unverified,
      percentage: verified + unverified > 0 ? (verified / (verified + unverified)) * 100 : 0
    };
  }

  /**
   * Get Response Rate
   */
  async getResponseRate(whereClause) {
    const reviewsWithResponses = await Review.count({
      where: whereClause,
      include: [{
        model: ReviewResponse,
        as: 'responses',
        required: true
      }]
    });

    const totalReviews = await Review.count({
      where: whereClause
    });

    return {
      responded: reviewsWithResponses,
      total: totalReviews,
      rate: totalReviews > 0 ? (reviewsWithResponses / totalReviews) * 100 : 0
    };
  }

  /**
   * Get Common Issues
   */
  async getCommonIssues(whereClause) {
    const reviews = await Review.findAll({
      where: {
        ...whereClause,
        rating: { [Op.lte]: 2 }
      },
      attributes: ['content', 'cons'],
      limit: 50
    });

    // Extract common negative keywords
    const negativeKeywords = ['poor', 'bad', 'terrible', 'awful', 'horrible', 'worst', 'disappointed', 'waste', 'broken', 'defective', 'slow', 'expensive', 'cheap', 'unreliable'];

    const issueCounts = {};

    reviews.forEach(review => {
      const text = `${review.content} ${review.cons || ''}`.toLowerCase();

      negativeKeywords.forEach(keyword => {
        if (text.includes(keyword)) {
          issueCounts[keyword] = (issueCounts[keyword] || 0) + 1;
        }
      });
    });

    return Object.entries(issueCounts)
      .sort(([,a], [,b]) => b - a)
      .slice(0, 10)
      .map(([issue, count]) => ({ issue, count }));
  }

  /**
   * Get Improvement Areas
   */
  async getImprovementAreas(whereClause) {
    const reviews = await Review.findAll({
      where: whereClause,
      attributes: ['pros', 'cons', 'content'],
      limit: 100
    });

    const improvements = [];

    reviews.forEach(review => {
      const text = `${review.pros || ''} ${review.cons || ''} ${review.content}`.toLowerCase();

      // Look for suggestion keywords
      if (text.includes('could be') || text.includes('should be') || text.includes('would be better') || text.includes('improve') || text.includes('better if')) {
        improvements.push({
          suggestion: text.substring(0, 200),
          rating: review.rating
        });
      }
    });

    return improvements.slice(0, 10);
  }

  /**
   * Get Review Views
   */
  async getReviewViews(reviewId, timeframe) {
    const days = timeframe === '7d' ? 7 : timeframe === '30d' ? 30 : 30;

    const views = await ReviewAnalytics.count({
      where: {
        reviewId,
        event: 'review_viewed',
        createdAt: { [Op.gte]: new Date(Date.now() - days * 24 * 60 * 60 * 1000) }
      }
    });

    return views;
  }

  /**
   * Get Review Reports
   */
  async getReviewReports(reviewId) {
    const reports = await ReviewReport.findAll({
      where: { reviewId },
      attributes: ['reason', 'description', 'createdAt']
    });

    return reports;
  }

  /**
   * Get Review Responses
   */
  async getReviewResponses(reviewId) {
    const responses = await ReviewResponse.findAll({
      where: { reviewId },
      include: [{
        model: Vendor,
        as: 'vendor',
        attributes: ['id', 'storeName']
      }],
      order: [['createdAt', 'ASC']]
    });

    return responses;
  }

  /**
   * Get Moderation History
   */
  async getModerationHistory(reviewId) {
    const history = await ReviewModeration.findAll({
      where: { reviewId },
      include: [{
        model: User,
        as: 'moderator',
        attributes: ['id', 'firstName', 'lastName']
      }],
      order: [['createdAt', 'DESC']]
    });

    return history;
  }

  /**
   * Track Review Event
   */
  async trackReviewEvent(reviewId, event, data = {}) {
    try {
      await ReviewAnalytics.create({
        reviewId,
        event,
        data,
        createdAt: new Date()
      });

    } catch (error) {
      logger.error('Track review event error:', error);
    }
  }
}

module.exports = new ReviewController();

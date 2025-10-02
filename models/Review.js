'use strict';
const { Model, Op } = require('sequelize');
const { v4: uuidv4 } = require('uuid');

module.exports = (sequelize, DataTypes) => {
  class Review extends Model {
    /**
     * Helper method for defining associations.
     */
    static associate(models) {
      // Define associations here
      Review.belongsTo(models.User, {
        foreignKey: 'userId',
        as: 'reviewer',
        onDelete: 'CASCADE'
      });

      Review.belongsTo(models.Product, {
        foreignKey: 'productId',
        as: 'product',
        onDelete: 'CASCADE'
      });

      Review.belongsTo(models.Order, {
        foreignKey: 'orderId',
        as: 'order',
        onDelete: 'CASCADE'
      });

      Review.belongsTo(models.OrderItem, {
        foreignKey: 'orderItemId',
        as: 'orderItem',
        onDelete: 'CASCADE'
      });

      Review.belongsTo(models.Vendor, {
        foreignKey: 'vendorId',
        as: 'vendor',
        onDelete: 'CASCADE'
      });

      Review.hasMany(models.ReviewImage, {
        foreignKey: 'reviewId',
        as: 'images',
        onDelete: 'CASCADE',
        hooks: true
      });

      Review.hasMany(models.ReviewVideo, {
        foreignKey: 'reviewId',
        as: 'videos',
        onDelete: 'CASCADE',
        hooks: true
      });

      Review.hasMany(models.ReviewVote, {
        foreignKey: 'reviewId',
        as: 'votes',
        onDelete: 'CASCADE',
        hooks: true
      });

      Review.hasMany(models.ReviewReport, {
        foreignKey: 'reviewId',
        as: 'reports',
        onDelete: 'CASCADE',
        hooks: true
      });

      Review.hasMany(models.ReviewResponse, {
        foreignKey: 'reviewId',
        as: 'responses',
        onDelete: 'CASCADE',
        hooks: true
      });

      Review.hasMany(models.ReviewModeration, {
        foreignKey: 'reviewId',
        as: 'moderations',
        onDelete: 'CASCADE',
        hooks: true
      });

      Review.hasMany(models.Notification, {
        foreignKey: 'reviewId',
        as: 'notifications',
        onDelete: 'CASCADE',
        hooks: true
      });

      // Review analytics
      Review.hasMany(models.ReviewAnalytics, {
        foreignKey: 'reviewId',
        as: 'analytics',
        onDelete: 'CASCADE',
        hooks: true
      });

      // Review tags/categories
      Review.belongsToMany(models.ReviewTag, {
        through: models.ReviewTagAssignment,
        foreignKey: 'reviewId',
        otherKey: 'reviewTagId',
        as: 'tags'
      });
    }

    /**
     * Static methods
     */

    // Get reviews for product
    static async getProductReviews(productId, options = {}) {
      const {
        page = 1,
        limit = 10,
        sortBy = 'createdAt',
        sortOrder = 'DESC',
        rating = null,
        verified = null,
        hasImages = null,
        hasVideos = null
      } = options;

      const whereClause = {
        productId,
        status: 'approved',
        isActive: true
      };

      if (rating) {
        whereClause.rating = rating;
      }

      if (verified === true) {
        whereClause.isVerifiedPurchase = true;
      }

      if (hasImages === true) {
        whereClause['$images.id$'] = { [Op.ne]: null };
      }

      if (hasVideos === true) {
        whereClause['$videos.id$'] = { [Op.ne]: null };
      }

      const reviews = await this.findAndCountAll({
        where: whereClause,
        include: [
          {
            model: sequelize.models.User,
            as: 'reviewer',
            attributes: ['id', 'firstName', 'lastName', 'avatar']
          },
          {
            model: sequelize.models.ReviewImage,
            as: 'images',
            required: hasImages === true,
            attributes: ['id', 'url', 'alt']
          },
          {
            model: sequelize.models.ReviewVideo,
            as: 'videos',
            required: hasVideos === true,
            attributes: ['id', 'url', 'thumbnail', 'duration']
          },
          {
            model: sequelize.models.ReviewVote,
            as: 'votes',
            attributes: []
          }
        ],
        attributes: [
          'id',
          'rating',
          'title',
          'content',
          'pros',
          'cons',
          'isVerifiedPurchase',
          'isRecommended',
          'createdAt',
          'updatedAt',
          [
            sequelize.fn('COUNT', sequelize.fn('DISTINCT', sequelize.col('votes.id'))),
            'helpfulCount'
          ]
        ],
        group: ['Review.id'],
        order: [[sortBy, sortOrder]],
        limit,
        offset: (page - 1) * limit,
        subQuery: false
      });

      return {
        reviews: reviews.rows,
        total: reviews.count.length,
        page,
        limit,
        totalPages: Math.ceil(reviews.count.length / limit)
      };
    }

    // Get average rating for product
    static async getProductAverageRating(productId) {
      const result = await this.findOne({
        where: {
          productId,
          status: 'approved',
          isActive: true
        },
        attributes: [
          [sequelize.fn('AVG', sequelize.col('rating')), 'averageRating'],
          [sequelize.fn('COUNT', sequelize.col('id')), 'totalReviews']
        ],
        raw: true
      });

      return {
        averageRating: parseFloat(result?.averageRating || 0),
        totalReviews: parseInt(result?.totalReviews || 0)
      };
    }

    // Get rating distribution for product
    static async getProductRatingDistribution(productId) {
      const distribution = await this.findAll({
        where: {
          productId,
          status: 'approved',
          isActive: true
        },
        attributes: [
          'rating',
          [sequelize.fn('COUNT', sequelize.col('id')), 'count']
        ],
        group: ['rating'],
        order: [['rating', 'DESC']],
        raw: true
      });

      const result = {};
      for (let i = 1; i <= 5; i++) {
        result[i] = 0;
      }

      distribution.forEach(item => {
        result[item.rating] = parseInt(item.count);
      });

      return result;
    }

    // Moderate review
    static async moderateReview(reviewId, action, moderatorId, reason = null) {
      const review = await this.findByPk(reviewId);
      if (!review) {
        throw new Error('Review not found');
      }

      const oldStatus = review.status;
      let newStatus;

      switch (action) {
        case 'approve':
          newStatus = 'approved';
          break;
        case 'reject':
          newStatus = 'rejected';
          break;
        case 'flag':
          newStatus = 'flagged';
          break;
        case 'delete':
          newStatus = 'deleted';
          break;
        default:
          throw new Error('Invalid moderation action');
      }

      review.status = newStatus;
      await review.save();

      // Create moderation record
      await sequelize.models.ReviewModeration.create({
        reviewId,
        moderatorId,
        action,
        oldStatus,
        newStatus,
        reason,
        createdAt: new Date()
      });

      return review;
    }

    /**
     * Instance methods
     */

    // Check if review is verified purchase
    isVerifiedPurchase() {
      return this.isVerifiedPurchase && this.orderId;
    }

    // Get review summary
    getSummary() {
      return {
        id: this.id,
        rating: this.rating,
        title: this.title,
        content: this.content,
        isVerifiedPurchase: this.isVerifiedPurchase(),
        isRecommended: this.isRecommended,
        createdAt: this.createdAt,
        helpfulCount: this.getHelpfulCount(),
        imagesCount: this.images?.length || 0,
        videosCount: this.videos?.length || 0
      };
    }

    // Get helpful count
    getHelpfulCount() {
      return this.votes?.filter(vote => vote.isHelpful).length || 0;
    }

    // Get unhelpful count
    getUnhelpfulCount() {
      return this.votes?.filter(vote => !vote.isHelpful).length || 0;
    }

    // Check if user can edit review
    canEdit(userId) {
      return this.userId === userId && this.status === 'pending';
    }

    // Check if user can delete review
    canDelete(userId) {
      return this.userId === userId || this.product?.vendorId === userId;
    }

    // Check if user can moderate review
    canModerate(userId) {
      // Check if user is admin or product vendor
      return this.product?.vendorId === userId;
    }

    // Add helpful vote
    async addHelpfulVote(userId) {
      const existingVote = await sequelize.models.ReviewVote.findOne({
        where: { reviewId: this.id, userId }
      });

      if (existingVote) {
        existingVote.isHelpful = true;
        await existingVote.save();
      } else {
        await sequelize.models.ReviewVote.create({
          reviewId: this.id,
          userId,
          isHelpful: true
        });
      }

      return true;
    }

    // Add unhelpful vote
    async addUnhelpfulVote(userId) {
      const existingVote = await sequelize.models.ReviewVote.findOne({
        where: { reviewId: this.id, userId }
      });

      if (existingVote) {
        existingVote.isHelpful = false;
        await existingVote.save();
      } else {
        await sequelize.models.ReviewVote.create({
          reviewId: this.id,
          userId,
          isHelpful: false
        });
      }

      return true;
    }

    // Report review
    async reportReview(userId, reason, description = null) {
      const report = await sequelize.models.ReviewReport.create({
        reviewId: this.id,
        reportedBy: userId,
        reason,
        description,
        status: 'pending'
      });

      // Flag review if reported
      if (this.status === 'approved') {
        this.status = 'flagged';
        await this.save();
      }

      return report;
    }

    // Add response to review
    async addResponse(vendorId, content) {
      if (this.product?.vendorId !== vendorId) {
        throw new Error('Only vendor can respond to reviews');
      }

      const response = await sequelize.models.ReviewResponse.create({
        reviewId: this.id,
        vendorId,
        content,
        createdAt: new Date()
      });

      return response;
    }

    // Update review statistics
    async updateStatistics() {
      const helpfulCount = await sequelize.models.ReviewVote.count({
        where: { reviewId: this.id, isHelpful: true }
      });

      const unhelpfulCount = await sequelize.models.ReviewVote.count({
        where: { reviewId: this.id, isHelpful: false }
      });

      this.helpfulVotes = helpfulCount;
      this.unhelpfulVotes = unhelpfulCount;
      this.helpfulnessRatio = helpfulCount + unhelpfulCount > 0
        ? helpfulCount / (helpfulCount + unhelpfulCount)
        : 0;

      await this.save({
        fields: ['helpfulVotes', 'unhelpfulVotes', 'helpfulnessRatio']
      });
    }

    // Check if review needs moderation
    needsModeration() {
      // Check for inappropriate content
      const inappropriateWords = ['spam', 'fake', 'scam', 'hate'];
      const content = `${this.title} ${this.content}`.toLowerCase();

      return inappropriateWords.some(word => content.includes(word));
    }

    // Get review sentiment
    getSentiment() {
      if (this.rating >= 4) return 'positive';
      if (this.rating <= 2) return 'negative';
      return 'neutral';
    }

    // Format review data for API response
    toJSON() {
      const values = super.toJSON();

      // Add computed fields
      values.summary = this.getSummary();
      values.helpfulCount = this.getHelpfulCount();
      values.unhelpfulCount = this.getUnhelpfulCount();
      values.sentiment = this.getSentiment();
      values.canEdit = this.canEdit(values.userId);
      values.canDelete = this.canDelete(values.userId);
      values.canModerate = this.canModerate(values.userId);
      values.needsModeration = this.needsModeration();

      return values;
    }
  }

  Review.init({
    id: {
      type: DataTypes.UUID,
      defaultValue: uuidv4,
      primaryKey: true,
      allowNull: false
    },
    userId: {
      type: DataTypes.UUID,
      allowNull: false,
      references: {
        model: 'Users',
        key: 'id'
      }
    },
    productId: {
      type: DataTypes.UUID,
      allowNull: false,
      references: {
        model: 'Products',
        key: 'id'
      }
    },
    orderId: {
      type: DataTypes.UUID,
      allowNull: true,
      references: {
        model: 'Orders',
        key: 'id'
      }
    },
    orderItemId: {
      type: DataTypes.UUID,
      allowNull: true,
      references: {
        model: 'OrderItems',
        key: 'id'
      }
    },
    vendorId: {
      type: DataTypes.UUID,
      allowNull: true,
      references: {
        model: 'Vendors',
        key: 'id'
      }
    },
    rating: {
      type: DataTypes.INTEGER,
      allowNull: false,
      validate: {
        min: {
          args: 1,
          msg: 'Rating must be at least 1'
        },
        max: {
          args: 5,
          msg: 'Rating cannot exceed 5'
        }
      }
    },
    title: {
      type: DataTypes.STRING,
      allowNull: false,
      validate: {
        notEmpty: {
          msg: 'Review title is required'
        },
        len: {
          args: [5, 100],
          msg: 'Review title must be between 5 and 100 characters'
        }
      }
    },
    content: {
      type: DataTypes.TEXT,
      allowNull: false,
      validate: {
        notEmpty: {
          msg: 'Review content is required'
        },
        len: {
          args: [10, 2000],
          msg: 'Review content must be between 10 and 2000 characters'
        }
      }
    },
    pros: {
      type: DataTypes.TEXT,
      allowNull: true,
      validate: {
        len: {
          args: [0, 1000],
          msg: 'Pros section cannot exceed 1000 characters'
        }
      }
    },
    cons: {
      type: DataTypes.TEXT,
      allowNull: true,
      validate: {
        len: {
          args: [0, 1000],
          msg: 'Cons section cannot exceed 1000 characters'
        }
      }
    },
    isVerifiedPurchase: {
      type: DataTypes.BOOLEAN,
      defaultValue: false,
      allowNull: false
    },
    isRecommended: {
      type: DataTypes.BOOLEAN,
      defaultValue: true,
      allowNull: false
    },
    status: {
      type: DataTypes.ENUM('pending', 'approved', 'rejected', 'flagged', 'deleted'),
      defaultValue: 'pending',
      allowNull: false
    },
    isActive: {
      type: DataTypes.BOOLEAN,
      defaultValue: true,
      allowNull: false
    },
    moderationReason: {
      type: DataTypes.TEXT,
      allowNull: true
    },
    moderatedBy: {
      type: DataTypes.UUID,
      allowNull: true,
      references: {
        model: 'Users',
        key: 'id'
      }
    },
    moderatedAt: {
      type: DataTypes.DATE,
      allowNull: true
    },
    helpfulVotes: {
      type: DataTypes.INTEGER,
      defaultValue: 0,
      allowNull: false,
      validate: {
        min: {
          args: 0,
          msg: 'Helpful votes cannot be negative'
        }
      }
    },
    unhelpfulVotes: {
      type: DataTypes.INTEGER,
      defaultValue: 0,
      allowNull: false,
      validate: {
        min: {
          args: 0,
          msg: 'Unhelpful votes cannot be negative'
        }
      }
    },
    helpfulnessRatio: {
      type: DataTypes.DECIMAL(3, 2),
      defaultValue: 0,
      allowNull: false,
      validate: {
        min: {
          args: 0,
          msg: 'Helpfulness ratio cannot be negative'
        },
        max: {
          args: 1,
          msg: 'Helpfulness ratio cannot exceed 1'
        }
      }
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
    modelName: 'Review',
    tableName: 'Reviews',
    timestamps: true,
    paranoid: true,
    indexes: [
      {
        fields: ['userId']
      },
      {
        fields: ['productId']
      },
      {
        fields: ['vendorId']
      },
      {
        fields: ['orderId']
      },
      {
        fields: ['rating']
      },
      {
        fields: ['status']
      },
      {
        fields: ['isVerifiedPurchase']
      },
      {
        fields: ['isActive']
      },
      {
        fields: ['createdAt']
      },
      {
        fields: ['helpfulnessRatio']
      }
    ]
  });

  // Hooks
  Review.beforeCreate(async (review) => {
    // Auto-moderate if needed
    if (review.needsModeration()) {
      review.status = 'flagged';
    }
  });

  Review.afterCreate(async (review) => {
    // Update product average rating
    const product = await sequelize.models.Product.findByPk(review.productId);
    if (product && review.status === 'approved') {
      await product.updateAverageRating();
    }

    // Update vendor rating if applicable
    if (review.vendorId) {
      const vendor = await sequelize.models.Vendor.findByPk(review.vendorId);
      if (vendor && review.status === 'approved') {
        await vendor.updateRating();
      }
    }

    // Send notification to vendor
    if (review.product?.vendorId) {
      await sequelize.models.Notification.create({
        userId: review.product.vendorId,
        type: 'new_review',
        title: 'New Review Received',
        message: `New ${review.rating}-star review for ${review.product?.name}`,
        data: {
          reviewId: review.id,
          productId: review.productId,
          rating: review.rating
        }
      });
    }
  });

  Review.afterUpdate(async (review) => {
    // Update statistics if votes changed
    if (review.changed('helpfulVotes') || review.changed('unhelpfulVotes')) {
      await review.updateStatistics();
    }

    // Update product rating if status changed
    if (review.changed('status') && review.productId) {
      const product = await sequelize.models.Product.findByPk(review.productId);
      if (product) {
        await product.updateAverageRating();
      }
    }

    // Update vendor rating if applicable
    if (review.changed('status') && review.vendorId) {
      const vendor = await sequelize.models.Vendor.findByPk(review.vendorId);
      if (vendor) {
        await vendor.updateRating();
      }
    }
  });

  return Review;
};

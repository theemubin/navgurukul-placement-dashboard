const { Client, GatewayIntentBits, EmbedBuilder, ChannelType } = require('discord.js');
const Settings = require('../models/Settings');
const InterestRequest = require('../models/InterestRequest');
const User = require('../models/User');
const Campus = require('../models/Campus');
const { formatDisplayDate } = require('../utils/dateFormat');

const DIGEST_TIMEZONE = process.env.INTEREST_REQUEST_REMINDER_TIMEZONE || 'Asia/Kolkata';

function getZonedParts(date, timeZone = DIGEST_TIMEZONE) {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
    }).formatToParts(date);

    const pick = (type) => parts.find((part) => part.type === type)?.value || '';
    return {
        dateKey: `${pick('year')}-${pick('month')}-${pick('day')}`,
        hour: parseInt(pick('hour') || '0', 10),
        minute: parseInt(pick('minute') || '0', 10)
    };
}

class DiscordService {
    /**
     * Give up on a rate limit only for sending messages to a channel, and only when the
     * wait is long. Login (/gateway/bot) and other calls keep waiting as Discord asks.
     */
    static shouldFailFastOnRateLimit(rateLimit = {}) {
        const waitMs = rateLimit.retryAfter || rateLimit.timeToReset || 0;
        const isMessageSend = rateLimit.method === 'POST' && /^\/channels\/[^/]+\/messages/.test(rateLimit.route || '');
        return isMessageSend && waitMs > 5000;
    }

    constructor() {
        this.client = null;
        this.isReady = false;
        this.isInitializing = false;
    }

    /**
     * Initialize Discord bot client
     */
    async initialize() {
        if (this.isInitializing || this.isReady) {
            return;
        }

        this.isInitializing = true;

        try {
            const settings = await Settings.getSettings();

            const settingToken = settings.discordConfig?.botToken?.trim();
            const envToken = process.env.DISCORD_BOT_TOKEN?.trim();
            const botToken = settingToken || envToken;
            const isEnabled = settings.discordConfig?.enabled || !!envToken || !!settingToken;

            if (!isEnabled) {
                console.log('Discord integration is disabled in settings and no bot token was found in settings or DISCORD_BOT_TOKEN');
                this.isInitializing = false;
                return;
            }

            if (!botToken) {
                console.log('Discord bot token not configured in settings or DISCORD_BOT_TOKEN environment variable');
                this.isInitializing = false;
                return;
            }

            if (settingToken) {
                console.log('Using Discord bot token from settings.discordConfig.botToken');
            } else if (envToken) {
                console.log('Using Discord bot token from DISCORD_BOT_TOKEN environment variable');
            }

            this.client = new Client({
                intents: [
                    GatewayIntentBits.Guilds,
                    GatewayIntentBits.GuildMessages
                ],
                // Message sends fail fast instead of waiting out a long rate limit (that held the
                // coordinator's "Send Message" open). Login and everything else still wait as
                // Discord asks: failing login on a rate limit leaves the bot offline.
                rest: {
                    timeout: 15000,
                    rejectOnRateLimit: (rateLimit) => DiscordService.shouldFailFastOnRateLimit(rateLimit)
                }
            });

            this.client.once('ready', () => {
                console.log(`\u2705 Discord bot logged in as ${this.client.user.tag}`);
                this.isReady = true;
                this.isInitializing = false;
            });

            this.client.on('error', (error) => {
                console.error('Discord client error:', error);
            });

            await this.client.login(botToken);
        } catch (error) {
            console.error('Failed to initialize Discord bot:', error.name, error.message || '', error.timeToReset ? `(rate limited, ${error.timeToReset} ms)` : '');
            if (this.client) this.client.destroy().catch?.(() => {});
            this.client = null;
            this.isReady = false;
            this.isInitializing = false;
        }
    }

    /**
     * Check if Discord is ready to send messages
     */
    async ensureReady() {
        if (!this.isReady && !this.isInitializing) {
            await this.initialize();
        }

        // Wait for initialization to complete
        let attempts = 0;
        while (this.isInitializing && attempts < 10) {
            await new Promise(resolve => setTimeout(resolve, 500));
            attempts++;
        }

        return this.isReady;
    }

    isValidDiscordUserId(userId) {
        return typeof userId === 'string' && /^\d{17,19}$/.test(userId);
    }

    /**
     * Every active PoC of the campus who has a Discord ID saved in their profile.
     * The PoC chosen in the campus settings (discordPocUserId) comes first.
     */
    async resolveCampusPocs(campus) {
        if (!campus?._id) return [];

        const campusId = campus._id;
        const pocs = await User.find({
            role: 'campus_poc',
            isActive: true,
            $or: [
                { campus: campusId },
                { managedCampuses: campusId },
                ...(campus.discordPocUserId ? [{ _id: campus.discordPocUserId }] : [])
            ],
            'discord.userId': { $regex: /^\d{17,19}$/ }
        }).select('firstName lastName discord.userId').lean();

        const valid = (pocs || []).filter((poc) => this.isValidDiscordUserId(poc.discord?.userId));
        if (valid.length === 0) {
            console.warn(`No configured Discord POC found for campus ${campus.name || campusId}`);
            return [];
        }

        const primaryId = campus.discordPocUserId ? String(campus.discordPocUserId) : '';
        const seen = new Set();
        return valid
            .sort((a, b) => (String(b._id) === primaryId) - (String(a._id) === primaryId))
            .filter((poc) => {
                if (seen.has(poc.discord.userId)) return false;
                seen.add(poc.discord.userId);
                return true;
            });
    }

    async resolveCampusPoc(campus) {
        const pocs = await this.resolveCampusPocs(campus);
        return pocs[0] || null;
    }

    async getCampus(campus) {
        if (!campus) return null;
        if (typeof campus === 'object' && campus._id) {
            return campus.discordChannelId !== undefined ? campus : Campus.findById(campus._id).lean();
        }
        return Campus.findById(campus).lean();
    }

    async getNotificationContext(campus) {
        const resolvedCampus = await this.getCampus(campus);
        const pocs = await this.resolveCampusPocs(resolvedCampus);
        const pocUserIds = pocs.map((poc) => poc.discord.userId);
        const pocMention = pocUserIds.map((userId) => `<@${userId}>`).join(' ');
        return { campus: resolvedCampus, poc: pocs[0] || null, pocs, pocUserIds, pocMention };
    }

    async sendToChannels(channelIds, payload) {
        const uniqueChannelIds = [...new Set(channelIds.filter(Boolean))];
        const { pocUserId, mentionUserIds = [], ...messagePayload } = payload;
        const allowedUserIds = [...new Set([pocUserId, ...mentionUserIds].filter((userId) => this.isValidDiscordUserId(userId)))];
        const results = [];

        for (const channelId of uniqueChannelIds) {
            try {
                const channel = await this.client.channels.fetch(channelId);
                if (!channel) throw new Error(`Channel ${channelId} not found`);
                const message = await channel.send({
                    ...messagePayload,
                    allowedMentions: messagePayload.allowedMentions || {
                        parse: [],
                        users: allowedUserIds
                    }
                });
                results.push({ channelId: channel.id, messageId: message.id });
            } catch (error) {
                console.error(`Discord delivery failed for channel ${channelId}:`, error);
                results.push({ channelId, error: error.message });
            }
        }

        return results;
    }

    async getConfiguredChannels(settings, type, campus) {
        const mainChannel = settings.discordConfig?.channels?.[type]
            || settings.discordConfig?.channels?.general
            || settings.discordConfig?.channels?.applicationUpdates;
        const campusChannel = campus?.discordChannelId;
        if (!mainChannel && !campusChannel) {
            console.warn(`No Discord channel configured for ${type}${campus?.name ? ` (${campus.name})` : ''}`);
        }
        return [...new Set([mainChannel, campusChannel].filter(Boolean))];
    }

    buildMentionChunks(userIds, prefix = '') {
        const mentions = [...new Set(userIds.filter((userId) => this.isValidDiscordUserId(userId)))]
            .map((userId) => `<@${userId}>`);
        const chunks = [];
        let currentChunk = prefix;

        for (const mention of mentions) {
            const nextChunk = currentChunk ? `${currentChunk} ${mention}` : mention;
            if (nextChunk.length > 2000 && currentChunk) {
                chunks.push(currentChunk);
                currentChunk = mention;
            } else {
                currentChunk = nextChunk;
            }
        }

        if (currentChunk || chunks.length === 0) chunks.push(currentChunk);
        return chunks;
    }

    async sendCoordinatorMessage(job, coordinator, students, messageText) {
        try {
            const ready = await this.ensureReady();
            if (!ready) {
                return { error: 'Discord bot is not ready', deliveries: [] };
            }

            const settings = await Settings.getSettings();
            const uniqueStudents = Array.from(
                new Map((students || []).filter((student) => student?._id).map((student) => [String(student._id), student])).values()
            );
            const studentDiscordIds = uniqueStudents.map((student) => student.discord?.userId);
            const campusesById = new Map();
            for (const student of uniqueStudents) {
                const campus = student.campus;
                const campusId = campus?._id || campus;
                if (campusId) campusesById.set(String(campusId), campus);
            }
            const campuses = await Promise.all(
                [...campusesById.values()].map((campus) => this.getCampus(campus))
            );
            const channelIds = [
                job.discordThreadId,
                settings.discordConfig?.channels?.general,
                ...campuses.map((campus) => campus?.discordChannelId)
            ].filter(Boolean);
            const uniqueChannelIds = [...new Set(channelIds)];
            if (uniqueChannelIds.length === 0) {
                return { error: 'No Discord destinations are configured for this job', deliveries: [] };
            }
            const mentionChunks = this.buildMentionChunks(studentDiscordIds);
            const coordinatorName = `${coordinator.firstName} ${coordinator.lastName}`.trim() || 'Coordinator';
            const embed = new EmbedBuilder()
                .setColor('#3b82f6')
                .setTitle(`💬 Coordinator Update: ${job.title}`)
                .setDescription(messageText)
                .addFields(
                    { name: '🏢 Company', value: job.company?.name || 'Not specified', inline: true },
                    { name: '👤 Coordinator', value: coordinatorName, inline: true },
                    { name: '👥 Process Participants', value: String(uniqueStudents.length), inline: true }
                )
                .setTimestamp();

            const deliveries = [];
            for (const channelId of uniqueChannelIds) {
                try {
                    const channel = await this.client.channels.fetch(channelId);
                    if (!channel) throw new Error('Channel not found');

                    for (let index = 0; index < mentionChunks.length; index += 1) {
                        const content = mentionChunks[index];
                        const mentionedUserIds = [...content.matchAll(/<@(\d{17,19})>/g)].map((match) => match[1]);
                        const message = await channel.send({
                            content,
                            embeds: index === 0 ? [embed] : [],
                            allowedMentions: { parse: [], users: mentionedUserIds }
                        });
                        deliveries.push({ channelId: channel.id, messageId: message.id });
                    }
                } catch (error) {
                    console.error(`Discord coordinator message failed for channel ${channelId}:`, error);
                    deliveries.push({ channelId, error: error.message });
                }
            }

            const threadDelivery = job.discordThreadId
                ? deliveries.find((delivery) => delivery.channelId === job.discordThreadId)
                : { channelId: null, error: 'Job has no Discord thread configured' };
            return {
                deliveries,
                threadDelivery,
                recipientCount: uniqueStudents.length
            };
        } catch (error) {
            console.error('Error sending coordinator Discord message:', error);
            return { error: error.message, deliveries: [] };
        }
    }

    /**
     * Send a new job posting notification
     * @param {Object} job - Job document
     * @param {Object} coordinator - User who created the job
     * @param {Array} eligibleStudents - List of eligible students
     */
    async sendJobPosting(job, coordinator, eligibleStudents = []) {
        try {
            const ready = await this.ensureReady();
            if (!ready) {
                console.log('Discord not ready, skipping job posting notification');
                return null;
            }

            const settings = await Settings.getSettings();
            const jobCampus = job.eligibility?.campuses?.length === 1
                ? await this.getCampus(job.eligibility.campuses[0])
                : null;
            const campusContext = await this.getNotificationContext(jobCampus);
            const jobCampuses = job.eligibility?.campuses?.length > 1
                ? await Promise.all(job.eligibility.campuses.map((campus) => this.getCampus(campus)))
                : [];
            const campusContexts = jobCampuses.length > 0
                ? await Promise.all(jobCampuses.map((campus) => this.getNotificationContext(campus)))
                : [campusContext];

            // Priority: Campus-specific channel (if job is for a single campus)
            let channelId = null;
            const generalChannel = settings.discordConfig?.channels?.general;
            const jobPostingsChannel = settings.discordConfig?.channels?.jobPostings;

            if (job.eligibility?.campuses?.length === 1) {
                const campus = campusContext.campus;
                // campus may be a populated object or just an id; prefer campus.discordChannelId when available
                const campusChannelId = campus?.discordChannelId || null;
                if (campusChannelId) {
                    channelId = campusChannelId;
                    console.log(`Using campus-specific channel ${channelId} for job posting`);
                } else if (generalChannel) {
                    // If campus has no channel, prefer sending to the general announcements channel
                    channelId = generalChannel;
                    console.log(`Job is for single campus but no campus Discord channel configured. Falling back to general announcements channel ${channelId}.`);
                } else if (jobPostingsChannel) {
                    channelId = jobPostingsChannel;
                    console.log(`Job is for single campus but no campus Discord channel configured. Falling back to jobPostings channel ${channelId}.`);
                } else {
                    console.log(`Job is for single campus but no campus Discord channel configured and no fallback. Skipping notification.`);
                    return null;
                }
            } else {
                // No single campus selected: prefer general announcements channel, then jobPostings channel as secondary fallback
                if (generalChannel) {
                    channelId = generalChannel;
                } else {
                    channelId = jobPostingsChannel || null;
                }
            }

            if (!channelId) {
                console.log('Target channel not configured for job posting');
                return null;
            }

            const channel = await this.client.channels.fetch(channelId);
            if (!channel) {
                throw new Error('Target channel for job posting not found');
            }

            // Create embed
            const applyUrl = `${process.env.FRONTEND_URL || 'http://localhost:5173'}/student/jobs/${job._id}`;
            
            let salaryText = 'Not disclosed';
            if (job.salary?.min || job.salary?.max) {
                if (job.salary.min && job.salary.max) {
                    if (job.salary.min === job.salary.max) {
                        salaryText = `₹${job.salary.min.toLocaleString('en-IN')}`;
                    } else {
                        salaryText = `₹${job.salary.min.toLocaleString('en-IN')} - ₹${job.salary.max.toLocaleString('en-IN')}`;
                    }
                } else if (job.salary.min) {
                    salaryText = `₹${job.salary.min.toLocaleString('en-IN')}`;
                } else if (job.salary.max) {
                    salaryText = `₹${job.salary.max.toLocaleString('en-IN')}`;
                }
            }

            const embed = new EmbedBuilder()
                .setColor('#3b82f6')
                .setTitle(`🆕 New Job: ${job.title}`)
                .setURL(applyUrl)
                .setDescription(job.description.substring(0, 300) + (job.description.length > 300 ? '...' : ''))
                .addFields(
                    { name: '🏢 Company', value: job.company.name, inline: true },
                    { name: '🎓 Campus', value: campusContext.campus?.name || 'All campuses', inline: true },
                    { name: '🏷️ Campus POC', value: [...new Set(campusContexts.flatMap((context) => context.pocUserIds))].map((userId) => `<@${userId}>`).join(' ') || 'Not configured', inline: true },
                    { name: '📍 Location', value: job.location || 'Not specified', inline: true },
                    { name: '💼 Type', value: job.jobType.replace('_', ' ').toUpperCase(), inline: true },
                    { name: '💰 Salary', value: salaryText, inline: true },
                    { name: '📅 Deadline', value: formatDisplayDate(job.applicationDeadline, 'Not specified'), inline: true },
                    { name: '🔗 Apply Here', value: `[Click to Apply](${applyUrl})`, inline: true }
                )
                .setTimestamp()
                .setFooter({ text: `Posted by ${coordinator.firstName} ${coordinator.lastName}` });

            const pocUserIds = [...new Set(campusContexts.flatMap((context) => context.pocUserIds))];
            const content = pocUserIds.map((userId) => `<@${userId}>`).join(' ');
            const message = await channel.send({
                content,
                embeds: [embed],
                allowedMentions: {
                    parse: [],
                    users: pocUserIds.filter((userId) => this.isValidDiscordUserId(userId))
                }
            });

            const broadcastChannel = generalChannel || jobPostingsChannel;
            const campusChannelIds = campusContexts.map((context) => context.campus?.discordChannelId);
            const additionalChannels = [broadcastChannel, ...campusChannelIds]
                .filter((targetChannelId) => targetChannelId && targetChannelId !== channelId);
            const additionalDeliveries = await this.sendToChannels(additionalChannels, {
                content,
                embeds: [embed],
                mentionUserIds: pocUserIds
            });

            // Create thread if enabled
            let thread = null;
            if (settings.discordConfig?.useThreads) {
                thread = await message.startThread({
                    name: `${job.company.name} - ${job.title}`.substring(0, 100),
                    autoArchiveDuration: 1440, // 24 hours
                    reason: 'Job posting discussion thread'
                });

                // Build role pings from settings
                const pingRoles = settings.discordConfig?.pingRoles || [];
                const roleMentions = pingRoles.map(id => `<@&${id}>`).join(' ');
                const threadMsg = `${roleMentions ? roleMentions + '\n' : ''}📋 **Job ID:** ${job._id}\n💬 Use this thread for updates and discussions about this job posting.\n🔗 **Apply:** ${applyUrl}`;
                await thread.send(threadMsg);
            }

            return {
                messageId: message.id,
                channelId: channel.id,
                threadId: thread?.id,
                deliveries: [
                    { channelId: channel.id, messageId: message.id },
                    ...additionalDeliveries
                ]
            };
        } catch (error) {
            console.error('Error sending job posting to Discord:', error);
            return { error: error.message };
        }
    }

    /**
     * Send application status update
     * @param {Object} application - Application document
     * @param {Object} job - Job document
     * @param {Object} student - Student user document
     * @param {Object} updatedBy - User who updated the application
     */
    async sendApplicationUpdate(application, job, student, updatedBy) {
        try {
            const ready = await this.ensureReady();
            if (!ready) return null;

            const settings = await Settings.getSettings();
            const context = await this.getNotificationContext(student.campus);
            const channelIds = await this.getConfiguredChannels(settings, 'applicationUpdates', context.campus);
            if (job.discordThreadId) channelIds.unshift(job.discordThreadId);

            const statusEmoji = {
                applied: '📝',
                shortlisted: '⭐',
                in_progress: '🔄',
                interviewing: '🎤',
                selected: '🎉',
                rejected: '❌',
                withdrawn: '↩️'
            };

            const statusColor = {
                applied: '#6b7280',
                shortlisted: '#f59e0b',
                in_progress: '#3b82f6',
                interviewing: '#8b5cf6',
                selected: '#10b981',
                rejected: '#ef4444',
                withdrawn: '#9ca3af'
            };

            const embed = new EmbedBuilder()
                .setColor(statusColor[application.status] || '#6b7280')
                .setTitle(`${statusEmoji[application.status]} Application Update`)
                .setDescription(`**${student.firstName} ${student.lastName}**'s application status changed`)
                .addFields(
                    { name: '🎓 Campus', value: context.campus?.name || 'N/A', inline: true },
                    { name: '💼 Job', value: job.title, inline: true },
                    { name: '🏢 Company', value: job.company.name, inline: true },
                    { name: '📊 New Status', value: application.status.replace('_', ' ').toUpperCase(), inline: true },
                    { name: '👤 Campus POC', value: context.pocMention || 'Not configured', inline: true },
                    { name: '👤 Updated By', value: `${updatedBy.firstName} ${updatedBy.lastName}`, inline: true }
                )
                .setTimestamp();

            // Add feedback if present
            if (application.feedback) {
                embed.addFields({ name: '💬 Feedback', value: application.feedback.substring(0, 1024) });
            }

            const mentions = [context.pocMention];
            if (settings.discordConfig?.mentionUsers && this.isValidDiscordUserId(student.discord?.userId)) {
                mentions.push(`<@${student.discord.userId}>`);
            }
            const results = await this.sendToChannels(channelIds, {
                content: mentions.filter(Boolean).join(' '),
                embeds: [embed],
                mentionUserIds: [
                    ...context.pocUserIds,
                    settings.discordConfig?.mentionUsers ? student.discord?.userId : null
                ]
            });
            return { deliveries: results, messageId: results.find(result => result.messageId)?.messageId };
        } catch (error) {
            console.error('Error sending application update to Discord:', error);
            return { error: error.message };
        }
    }

    async sendInterestRequestNotification(interestRequest, student, job) {
        try {
            const ready = await this.ensureReady();
            if (!ready) return null;

            const settings = await Settings.getSettings();
            const context = await this.getNotificationContext(student.campus);
            const channelIds = await this.getConfiguredChannels(settings, 'applicationUpdates', context.campus);

            const applyLink = `${process.env.FRONTEND_URL || 'http://localhost:3000'}/campus-poc/interest-requests`;
            const reasons = (interestRequest.reason || '').trim();
            const gapText = Array.isArray(interestRequest.acknowledgedGaps) && interestRequest.acknowledgedGaps.length > 0
                ? interestRequest.acknowledgedGaps.slice(0, 5).join(', ')
                : 'Not provided';

            const embed = new EmbedBuilder()
                .setColor('#f59e0b')
                .setTitle('🧭 New Interest Request')
                .setURL(applyLink)
                .setDescription(`**${student.firstName} ${student.lastName}** wants to apply for **${job.title}** at **${job.company?.name || 'Unknown Company'}**.`)
                .addFields(
                    { name: '🎓 Campus', value: context.campus?.name || 'N/A', inline: true },
                    { name: '🏷️ Campus POC', value: context.pocMention || 'Not configured', inline: true },
                    { name: '📊 Match', value: `${interestRequest.matchDetails?.overallPercentage || 0}%`, inline: true },
                    { name: '📝 Gaps', value: gapText.substring(0, 1024), inline: false },
                    { name: '💬 Reason', value: reasons ? reasons.substring(0, 1024) : 'No reason provided', inline: false },
                    { name: '🔗 Review', value: `[Open request](${applyLink})`, inline: false }
                )
                .setTimestamp();

            const mentions = [context.pocMention];
            if (settings.discordConfig?.mentionUsers && this.isValidDiscordUserId(student.discord?.userId)) {
                mentions.push(`<@${student.discord.userId}>`);
            }
            const results = await this.sendToChannels(channelIds, {
                content: mentions.filter(Boolean).join(' '),
                embeds: [embed],
                mentionUserIds: [
                    ...context.pocUserIds,
                    settings.discordConfig?.mentionUsers ? student.discord?.userId : null
                ]
            });
            return { deliveries: results, messageId: results.find(result => result.messageId)?.messageId };
        } catch (error) {
            console.error('Error sending interest request Discord notification:', error);
            return { error: error.message };
        }
    }

    async sendPendingInterestRequestDigest(slot = 'morning') {
        try {
            const ready = await this.ensureReady();
            if (!ready) return { skipped: true, reason: 'discord-not-ready' };

            const settings = await Settings.getSettings();
            const fallbackChannelId = settings.discordConfig?.channels?.general || settings.discordConfig?.channels?.applicationUpdates || '';
            const currentParts = getZonedParts(new Date());
            const slotState = settings.interestRequestDigest?.[slot] || {};
            const lastSentAt = slotState.lastSentAt ? getZonedParts(new Date(slotState.lastSentAt)) : null;

            if (lastSentAt && lastSentAt.dateKey === currentParts.dateKey) {
                return { skipped: true, reason: 'already-sent' };
            }

            const pendingRequests = await InterestRequest.find({ status: 'pending' })
                .populate({
                    path: 'student',
                    select: 'firstName lastName email campus discord',
                    populate: { path: 'campus', select: 'name discordChannelId' }
                })
                .populate('job', 'title company.name')
                .sort({ createdAt: -1 })
                .lean();

            const requestsByCampus = new Map();
            for (const request of pendingRequests) {
                const campus = request.student?.campus;
                if (!campus?._id) continue;

                const campusId = String(campus._id);
                if (!requestsByCampus.has(campusId)) {
                    requestsByCampus.set(campusId, { campus, requests: [] });
                }
                requestsByCampus.get(campusId).requests.push(request);
            }

            if (requestsByCampus.size === 0) {
                settings.interestRequestDigest = settings.interestRequestDigest || {};
                settings.interestRequestDigest[slot] = {
                    lastSentAt: new Date(),
                    lastCount: 0
                };
                await settings.save();
                return { sent: 0, campuses: 0 };
            }

            let sentCount = 0;
            for (const { campus, requests } of requestsByCampus.values()) {
                const channelId = campus.discordChannelId || fallbackChannelId;
                if (!channelId) continue;

                const channel = await this.client.channels.fetch(channelId);
                if (!channel) continue;

                const total = requests.length;
                const title = slot === 'evening'
                    ? '🌙 Evening Pending Interest Requests'
                    : '🌅 Morning Pending Interest Requests';
                const topRequests = requests.slice(0, 5).map((request, index) => {
                    const studentName = [request.student?.firstName, request.student?.lastName].filter(Boolean).join(' ') || 'Student';
                    const companyName = request.job?.company?.name || 'Unknown Company';
                    return `${index + 1}. ${studentName} - ${request.job?.title || 'Unknown Job'} (${companyName})`;
                });

                const embed = new EmbedBuilder()
                    .setColor('#3b82f6')
                    .setTitle(title)
                    .setDescription(`There are **${total} pending interest request${total === 1 ? '' : 's'}** for **${campus.name}**.`)
                    .addFields(
                        { name: '🏫 Campus', value: campus.name, inline: true },
                        { name: '📊 Pending Count', value: String(total), inline: true },
                        {
                            name: '🕒 Recent Pending Requests',
                            value: topRequests.length > 0 ? topRequests.join('\n').substring(0, 1024) : 'No pending requests',
                            inline: false
                        },
                        {
                            name: '🔗 Review Queue',
                            value: `[Open campus queue](${process.env.FRONTEND_URL || 'http://localhost:3000'}/campus-poc/interest-requests)`,
                            inline: false
                        }
                    )
                    .setTimestamp();

                const context = await this.getNotificationContext(campus._id);
                await channel.send({
                    content: context.pocMention || undefined,
                    embeds: [embed],
                    allowedMentions: { parse: [], users: context.pocUserIds }
                });
                sentCount += 1;
            }

            settings.interestRequestDigest = settings.interestRequestDigest || {};
            settings.interestRequestDigest[slot] = {
                lastSentAt: new Date(),
                lastCount: pendingRequests.length
            };
            await settings.save();

            return { sent: sentCount, campuses: requestsByCampus.size, pending: pendingRequests.length };
        } catch (error) {
            console.error('Error sending pending interest request digest:', error);
            return { error: error.message };
        }
    }

    /**
     * Send profile update notification
     * @param {Object} student - Student user document
     * @param {String} updateType - Type of update ('approved', 'needs_revision', etc.)
     * @param {Object} updatedBy - User who updated the profile
     */
    async sendProfileUpdate(student, updateType, updatedBy) {
        try {
            const ready = await this.ensureReady();
            if (!ready) return null;

            const settings = await Settings.getSettings();


            const context = await this.getNotificationContext(student.campus);
            const channelIds = await this.getConfiguredChannels(settings, 'profileUpdates', context.campus);

            const typeConfig = {
                approved: { emoji: '✅', color: '#10b981', title: 'Profile Approved' },
                needs_revision: { emoji: '📝', color: '#f59e0b', title: 'Profile Needs Revision' },
                submitted: { emoji: '📤', color: '#3b82f6', title: 'Profile Submitted for Review' }
            };

            const config = typeConfig[updateType] || typeConfig.approved;

            const embed = new EmbedBuilder()
                .setColor(config.color)
                .setTitle(`${config.emoji} ${config.title}`)
                .setDescription(`**${student.firstName} ${student.lastName}**'s profile has been updated`)
                .addFields(
                    { name: '🎓 Campus', value: context.campus?.name || 'N/A', inline: true },
                    { name: '🏷️ Campus POC', value: context.pocMention || 'Not configured', inline: true },
                    { name: '👤 Updated By', value: `${updatedBy.firstName} ${updatedBy.lastName}`, inline: true }
                )
                .setTimestamp();

            // Add revision notes if present
            if (updateType === 'needs_revision' && student.studentProfile?.revisionNotes) {
                embed.addFields({ name: '📋 Notes', value: student.studentProfile.revisionNotes.substring(0, 1024) });
            }

            const mentions = [context.pocMention];
            if (settings.discordConfig?.mentionUsers && this.isValidDiscordUserId(student.discord?.userId)) {
                mentions.push(`<@${student.discord.userId}>`);
            }
            const results = await this.sendToChannels(channelIds, {
                content: mentions.filter(Boolean).join(' '),
                embeds: [embed],
                mentionUserIds: context.pocUserIds
            });
            return { deliveries: results, messageId: results.find(result => result.messageId)?.messageId };
        } catch (error) {
            console.error('Error sending profile update to Discord:', error);
            return { error: error.message };
        }
    }

    /**
     * Send bulk action notification
     * @param {Object} job - Job document
     * @param {Number} count - Number of applicants affected
     * @param {String} action - Action performed
     * @param {Object} coordinator - User who performed the action
     */
    async sendBulkUpdate(job, count, action, coordinator, affectedStudents = []) {
        try {
            const ready = await this.ensureReady();
            if (!ready) return null;

            const settings = await Settings.getSettings();
            let channel = null;

            // Prioritize thread
            if (job.discordThreadId) {
                try {
                    channel = await this.client.channels.fetch(job.discordThreadId);
                } catch (e) {
                    console.warn(`Failed to fetch thread ${job.discordThreadId}`);
                }
            }

            if (!channel) {
                const channelId = settings.discordConfig?.channels?.applicationUpdates;
                if (!channelId) return null;

                channel = await this.client.channels.fetch(channelId);
                if (!channel) throw new Error('Application updates channel not found');
            }

            // Build affected students mention/name list. Keep mentions within Discord's content limit.
            const mentionUsers = settings.discordConfig?.mentionUsers;
            const mentions = [];
            const names = [];

            const uniqueStudents = Array.from(
                new Map((affectedStudents || []).map((student) => [String(student._id), student])).values()
            );

            for (const s of uniqueStudents) {
                const fullName = `${s.firstName || ''} ${s.lastName || ''}`.trim() || 'Unnamed';
                if (mentionUsers && s.discordUserId) {
                    mentions.push(`<@${s.discordUserId}>`);
                } else {
                    names.push(fullName);
                }
            }

            let listDisplay = '';
            if (mentions.length > 0) {
                listDisplay = mentions.join(' ');
            } else if (names.length > 0) {
                listDisplay = names.join(', ');
            }

            const embed = new EmbedBuilder()
                .setColor('#8b5cf6')
                .setTitle('📦 Bulk Action Performed')
                .setDescription(`${count} applicant${count !== 1 ? 's' : ''} updated for **${job.title}**`)
                .addFields(
                    { name: '🏢 Company', value: job.company.name, inline: true },
                    { name: '⚡ Action', value: action, inline: true },
                    { name: '👤 By', value: `${coordinator.firstName} ${coordinator.lastName}`, inline: true }
                )
                .setTimestamp();

            if (listDisplay) {
                // Truncate to Discord field limit (1024 chars)
                const truncated = listDisplay.substring(0, 1020) + (listDisplay.length > 1020 ? '...' : '');
                embed.addFields({ name: '👥 Affected', value: truncated });
            }

            // Include every eligible moved-forward student mention that fits Discord's 2,000-character limit.
            const content = mentions.reduce((result, mention) => {
                const next = result ? `${result} ${mention}` : mention;
                return next.length <= 2000 ? next : result;
            }, '');

            const allowedUserIds = [...new Set(
                uniqueStudents
                    .map((student) => student.discordUserId)
                    .filter((userId) => this.isValidDiscordUserId(userId))
            )];
            const message = await channel.send({
                content,
                embeds: [embed],
                allowedMentions: { parse: [], users: allowedUserIds }
            });

            return {
                messageId: message.id,
                channelId: channel.id
            };
        } catch (error) {
            console.error('Error sending bulk update to Discord:', error);
            return { error: error.message };
        }
    }

    /**
     * Create a thread for ongoing updates
     * @param {String} channelId - Channel ID where thread should be created
     * @param {String} threadName - Name of the thread
     * @param {String} initialMessage - Initial message in the thread
     */
    async createThread(channelId, threadName, initialMessage) {
        try {
            const ready = await this.ensureReady();
            if (!ready) return null;

            const channel = await this.client.channels.fetch(channelId);
            if (!channel) throw new Error('Channel not found');

            const thread = await channel.threads.create({
                name: threadName.substring(0, 100),
                autoArchiveDuration: 1440,
                type: ChannelType.PublicThread,
                reason: 'Automated thread creation'
            });

            if (initialMessage) {
                await thread.send(initialMessage);
            }

            return thread;
        } catch (error) {
            console.error('Error creating thread:', error);
            return null;
        }
    }

    /**
     * Send message to an existing thread
     * @param {String} threadId - Thread ID
     * @param {String} message - Message to send
     */
    async sendToThread(threadId, message) {
        try {
            const ready = await this.ensureReady();
            if (!ready) return null;

            const thread = await this.client.channels.fetch(threadId);
            if (!thread) throw new Error('Thread not found');

            const sentMessage = await thread.send(message);
            return sentMessage;
        } catch (error) {
            console.error('Error sending to thread:', error);
            return null;
        }
    }

    /**
     * Get server information
     */
    async getServerInfo() {
        try {
            const ready = await this.ensureReady();
            if (!ready) return null;

            const settings = await Settings.getSettings();
            const guildId = settings.discordConfig?.guildId;

            if (!guildId) return null;

            const guild = await this.client.guilds.fetch(guildId);
            if (!guild) return null;

            const channels = await guild.channels.fetch();
            const textChannels = channels.filter(ch => ch.type === ChannelType.GuildText);

            return {
                name: guild.name,
                memberCount: guild.memberCount,
                channels: textChannels.map(ch => ({
                    id: ch.id,
                    name: ch.name
                }))
            };
        } catch (error) {
            console.error('Error getting server info:', error);
            return null;
        }
    }

    /**
     * Test Discord connection
     */
    async testConnection() {
        try {
            const ready = await this.ensureReady();
            if (!ready) {
                return { success: false, message: 'Discord bot not ready' };
            }

            const settings = await Settings.getSettings();
            const channelId = settings.discordConfig?.channels?.general;

            if (!channelId) {
                return { success: false, message: 'Test channel not configured' };
            }

            const channel = await this.client.channels.fetch(channelId);
            if (!channel) {
                return { success: false, message: 'Test channel not found' };
            }

            const embed = new EmbedBuilder()
                .setColor('#10b981')
                .setTitle('✅ Discord Integration Test')
                .setDescription('Discord bot is connected and working properly!')
                .setTimestamp();

            await channel.send({ embeds: [embed] });

            return { success: true, message: 'Test message sent successfully' };
        } catch (error) {
            return { success: false, message: error.message };
        }
    }

    /**
     * Send self-application notification
     * @param {Object} selfApplication - Self-application document
     * @param {Object} student - Student user document
     */
    async sendSelfApplicationNotification(selfApplication, student) {
        try {
            const ready = await this.ensureReady();
            if (!ready) return null;

            const settings = await Settings.getSettings();
            const context = await this.getNotificationContext(student.campus);
            let channelId = null;

            // Prioritize campus-specific channel (Mandatory for self-applications)
            if (context.campus?.discordChannelId) {
                channelId = context.campus.discordChannelId;
            } else if (settings.discordConfig?.channels?.jobPostings || settings.discordConfig?.channels?.general) {
                channelId = settings.discordConfig?.channels?.jobPostings || settings.discordConfig?.channels?.general;
                console.log(`Self-application for student with no campus Discord channel. Falling back to global channel.`);
            } else {
                console.log(`Self-application for student with no campus Discord channel and no fallback. Skipping notification.`);
                return null;
            }

            const channel = await this.client.channels.fetch(channelId);
            if (!channel) throw new Error('Channel not found');

            const embed = new EmbedBuilder()
                .setColor('#3b82f6')
                .setTitle(`🏠 New Self-Application: ${selfApplication.jobTitle}`)
                .setDescription(`**${student.firstName} ${student.lastName}** applied externally`)
                .addFields(
                    { name: '🎓 Campus', value: context.campus?.name || 'N/A', inline: true },
                    { name: '🏷️ Campus POC', value: context.pocMention || 'Not configured', inline: true },
                    { name: '🏢 Company', value: selfApplication.company.name, inline: true },
                    { name: '📍 Location', value: selfApplication.location || 'N/A', inline: true },
                    { name: '📅 Date', value: formatDisplayDate(selfApplication.applicationDate, 'N/A'), inline: true }
                )
                .setTimestamp();

            const message = await channel.send({
                content: context.pocMention,
                embeds: [embed],
                allowedMentions: {
                    parse: [],
                    users: context.pocUserIds
                }
            });
            const mainChannel = settings.discordConfig?.channels?.jobPostings
                || settings.discordConfig?.channels?.general;
            const additionalDeliveries = await this.sendToChannels(
                [mainChannel === channelId ? null : mainChannel],
                { content: context.pocMention, embeds: [embed], mentionUserIds: context.pocUserIds }
            );

            let threadId = null;
            if (settings.discordConfig?.useThreads) {
                const thread = await message.startThread({
                    name: `App: ${student.firstName} - ${selfApplication.company.name}`.substring(0, 100),
                    autoArchiveDuration: 1440,
                    reason: 'Self-application tracking thread'
                });
                threadId = thread.id;
                await thread.send(`📝 Thread for status updates on ${student.firstName}'s application to ${selfApplication.company.name}.`);
            }

            return {
                messageId: message.id,
                channelId: channel.id,
                threadId,
                deliveries: [{ channelId: channel.id, messageId: message.id }, ...additionalDeliveries]
            };
        } catch (error) {
            console.error('Error sending self-application to Discord:', error);
            return { error: error.message };
        }
    }

    /**
     * Send self-application status update
     */
    async sendSelfApplicationUpdate(selfApplication, student, updatedBy) {
        try {
            const ready = await this.ensureReady();
            if (!ready) return null;

            const settings = await Settings.getSettings();
            const context = await this.getNotificationContext(student.campus);
            let channel = null;

            if (selfApplication.discordThreadId) {
                try {
                    channel = await this.client.channels.fetch(selfApplication.discordThreadId);
                } catch (e) {
                    console.warn('Failed to fetch self-app thread, falling back');
                }
            }

            if (!channel) {
                let channelId = context.campus?.discordChannelId;
                if (!channelId) {
                    channelId = settings.discordConfig?.channels?.applicationUpdates || settings.discordConfig?.channels?.general;
                }
                
                if (!channelId) {
                    console.log('No campus channel or fallback for self-app update, skipping');
                    return null;
                }
                channel = await this.client.channels.fetch(channelId);
            }

            if (!channel) return null;

            const statusEmoji = {
                applied: '📝',
                screening: '🔍',
                in_progress: '🔄',
                interview_scheduled: '📅',
                interview_completed: '✅',
                offer_received: '🎉',
                offer_accepted: '🤝',
                offer_declined: '🚫',
                rejected: '❌',
                withdrawn: '↩️'
            };

            const embed = new EmbedBuilder()
                .setColor('#f59e0b')
                .setTitle(`${statusEmoji[selfApplication.status] || '🔔'} Status Update: ${selfApplication.status.replace('_', ' ').toUpperCase()}`)
                .setDescription(`**${student.firstName} ${student.lastName}**'s external application to **${selfApplication.company.name}** has changed.`)
                .addFields(
                    { name: '🎓 Campus', value: context.campus?.name || 'N/A', inline: true },
                    { name: '🏷️ Campus POC', value: context.pocMention || 'Not configured', inline: true },
                    { name: '💼 Position', value: selfApplication.jobTitle, inline: true },
                    { name: '👤 Updated By', value: `${updatedBy.firstName} ${updatedBy.lastName}`, inline: true }
                )
                .setTimestamp();

            if (selfApplication.notes) {
                embed.addFields({ name: '💬 Notes', value: selfApplication.notes.substring(0, 500) });
            }

            const message = await channel.send({
                content: context.pocMention,
                embeds: [embed],
                allowedMentions: {
                    parse: [],
                    users: context.pocUserIds
                }
            });
            const mainChannel = settings.discordConfig?.channels?.applicationUpdates
                || settings.discordConfig?.channels?.general;
            const additionalDeliveries = await this.sendToChannels(
                [context.campus?.discordChannelId, mainChannel]
                    .filter((channelId) => channelId && channelId !== channel.id),
                { content: context.pocMention, embeds: [embed], mentionUserIds: context.pocUserIds }
            );
            return { messageId: message.id, deliveries: [{ channelId: channel.id, messageId: message.id }, ...additionalDeliveries] };
        } catch (error) {
            console.error('Error sending self-app update to Discord:', error);
            return null;
        }
    }

    /**
     * Send notification to eligible students about a job
     * @param {Object} job - Job document
     * @param {Array} students - List of eligible student documents
     * @param {Object} campus - Campus document
     * @param {Object} coordinator - User who triggered the notification
     * @param {String} existingThreadId - Optional ID of an existing thread to reuse
     */
    async sendEligibleStudentsNotification(job, students, campus, coordinator, existingThreadId = null) {
        try {
            const ready = await this.ensureReady();
            if (!ready) return null;

            const channelId = campus.discordChannelId;
            if (!channelId && !existingThreadId) {
                console.log(`No Discord channel configured for campus ${campus.name}`);
                return null;
            }

            let targetChannel = null;
            if (existingThreadId) {
                try {
                    targetChannel = await this.client.channels.fetch(existingThreadId);
                } catch (e) {
                    console.warn(`Could not fetch existing thread ${existingThreadId}, falling back to campus channel`);
                }
            }

            if (!targetChannel && channelId) {
                targetChannel = await this.client.channels.fetch(channelId);
            }

            if (!targetChannel) throw new Error('Target Discord channel or thread not found');

            const applyUrl = `${process.env.FRONTEND_URL || 'http://localhost:3000'}/student/jobs/${job._id}`;
            
            const embed = new EmbedBuilder()
                .setColor('#6366f1')
                .setTitle(`🚀 New Job Alert: ${job.title}`)
                .setURL(applyUrl)
                .setDescription(`A new job opportunity is available for you at **${job.company?.name || 'a top company'}**!\n\n**[Click here to Apply Now](${applyUrl})**`)
                .addFields(
                    { name: '🏢 Company', value: job.company?.name || 'N/A', inline: true },
                    { name: '📍 Location', value: job.location || 'N/A', inline: true },
                    { name: '📅 Deadline', value: job.applicationDeadline ? formatDisplayDate(job.applicationDeadline) : 'Not specified', inline: true },
                    { name: '🔗 Apply Directly', value: `[Dashboard Link](${applyUrl})` }
                )
                .setTimestamp()
                .setFooter({ text: `Targeted notification for eligible students • POC: ${coordinator.firstName}` });

            // Collect mentions for students with Discord IDs
            const mentions = students
                .filter(s => s.discord?.userId || (s.studentProfile?.externalData?.ghar?.extraAttributes?.Discord_ID))
                .map(s => `<@${s.discord?.userId || s.studentProfile?.externalData?.ghar?.extraAttributes?.Discord_ID}>`);

            let content = `📢 **Attention Eligible Students!**\n`;
            if (mentions.length > 0) {
                const mentionLimit = 20;
                if (mentions.length > mentionLimit) {
                    content += mentions.slice(0, mentionLimit).join(' ') + ` and ${mentions.length - mentionLimit} others...`;
                } else {
                    content += mentions.join(' ');
                }
            }

            const message = await targetChannel.send({ content, embeds: [embed] });

            // Create thread if it doesn't exist yet and we're in a regular channel
            let threadId = existingThreadId;
            if (!existingThreadId && targetChannel.type === ChannelType.GuildText) {
                try {
                    const thread = await message.startThread({
                        name: `Job: ${job.company.name} - ${job.title}`.substring(0, 100),
                        autoArchiveDuration: 1440,
                        reason: 'Eligible students notification thread'
                    });
                    threadId = thread.id;
                    await thread.send(`📋 **Job Discussion Thread**\nThis thread is for students of **${campus.name}** campus to discuss this opportunity. Use this space for any questions!`);
                } catch (e) {
                    console.error('Failed to create thread for eligible students:', e);
                }
            }

            return {
                messageId: message.id,
                channelId: targetChannel.id,
                threadId: threadId
            };
        } catch (error) {
            console.error('Error sending eligible students notification:', error);
            return { error: error.message };
        }
    }

    async shutdown() {
        if (this.client) {
            await this.client.destroy();
            this.isReady = false;
            console.log('Discord bot disconnected');
        }
    }
}

// Export singleton instance
module.exports = new DiscordService();

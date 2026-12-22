const axios = require('axios');

/**
 * Service to interact with Ghar Dashboard Dashboard (Zoho) APIs
 * Base URL: https://ghar.navgurukul.org
 */
class GharApiService {
    constructor() {
        this.baseURL = 'https://ghar.navgurukul.org';
        this.token = process.env.NAVGURUKUL_API_TOKEN;
        // Where the attendance app's days are sent (POST, JSON "navgurukul.attendance.day/1"). Empty until Ghar gives
        // the address: the attendance push then answers 503 and nothing is sent.
        this.attendanceURL = '';
        
        if (this.token) {
            console.log(`[GharAPI] Service initialized with token: ${this.token.substring(0, 10)}...`);
        } else {
            console.warn('[GharAPI] Service initialized WITHOUT token (NAVGURUKUL_API_TOKEN is missing)');
        }

        // Create axios instance with default config
        this.client = axios.create({
            baseURL: this.baseURL,
            timeout: 15000,
            headers: {
                'Content-Type': 'application/json',
                'Accept': 'application/json'
            }
        });

        // Add request interceptor to include auth token
        this.client.interceptors.request.use(
            (config) => {
                if (this.token && typeof this.token === 'string') {
                    // Extract JWT if it's duplicated in .env (common issue)
                    const jwtMarker = 'eyJhbGci';
                    let tokenToUse = this.token.trim();
                    if (tokenToUse.includes(jwtMarker)) {
                        tokenToUse = jwtMarker + tokenToUse.split(jwtMarker).pop();
                    }
                    
                    // Most APIs expect Bearer prefix for JWT
                    config.headers['Authorization'] = tokenToUse.startsWith('Bearer ') 
                        ? tokenToUse 
                        : `Bearer ${tokenToUse}`;
                }
                return config;
            },
            (error) => {
                return Promise.reject(error);
            }
        );

        // Add response interceptor for error handling
        this.client.interceptors.response.use(
            (response) => response,
            (error) => {
                const tokenHint = this.token ? `${this.token.slice(0, 10)}...${this.token.slice(-5)}` : 'MISSING';
                console.error('Ghar API Error:', {
                    endpoint: error.config?.url,
                    status: error.response?.status,
                    message: error.response?.data?.message || error.message,
                    tokenHint
                });
                return Promise.reject(error);
            }
        );
    }

    /**
     * Generic fetch helper to call the same endpoints on alternative base URLs (e.g., dashnrd)
     * Preserves Authorization header behavior using the configured token.
     * @param {string} baseURL - Full base URL (e.g., https://dashnrd.navgurukul.org)
     * @param {string} path - Path under /gharZoho/... to call
     * @param {Object} options - Axios request options (params, timeout, etc.)
     */
    async fetchFrom(baseURL, path, options = {}) {
        try {
            const instance = axios.create({
                baseURL,
                timeout: options.timeout || 15000,
                headers: {
                    'Content-Type': 'application/json',
                    'Accept': 'application/json'
                }
            });

            // attach token if present; allow override via options.token
            const tokenSource = options.token || this.token;
            if (tokenSource && typeof tokenSource === 'string') {
                const jwtMarker = 'eyJhbGci';
                let tokenToUse = tokenSource.trim();
                if (tokenToUse.includes(jwtMarker)) {
                    tokenToUse = jwtMarker + tokenToUse.split(jwtMarker).pop();
                }
                instance.defaults.headers['Authorization'] = tokenToUse.startsWith('Bearer ') ? tokenToUse : `Bearer ${tokenToUse}`;
            }

            const resp = await instance.get(path, { params: options.params || {} });
            return resp;
        } catch (error) {
            console.error('[GharAPI] fetchFrom error:', { baseURL, path, message: error.message });
            throw error;
        }
    }

    /**
     * Fetch filtered students from Ghar Zoho using the filter endpoint
     * @param {Object} filters - Filter parameters (campus, school, status, etc.)
     * @param {boolean} _isDev - (Deprecated) Now forced to true to match Zoho API behavior
     * @returns {Promise<Array>} List of students
     */
    async fetchFilteredStudents(filters = {}, _isDev = true) {
        try {
            // Force isDev to true as requested by user
            const isDev = true; 
            const params = {
                ...filters,
                isDev,
                stdIdStart: filters.stdIdStart || 1,
                stdIdEnd: filters.stdIdEnd || 5000
            };
            
            console.log(`[GharSync] Fetching students:`, {
                url: this.baseURL + '/gharZoho/students/filter',
                params,
                tokenAvailable: !!this.token,
                tokenPrefixCorrect: this.token?.startsWith('eyJhbGci')
            });
            const response = await this.client.get('/gharZoho/students/filter', { params });

            if (response.data && response.data.students && Array.isArray(response.data.students)) {
                return response.data.students;
            }
            return [];
        } catch (error) {
            console.error('[GharSync] Fetch filtered students failed:', error.message);
            throw error;
        }
    }

    /**
     * Fetch all active students from Ghar Zoho
     * @param {boolean} _isDev - (Deprecated) Now forced to true
     * @returns {Promise<Array>} List of students
     */
    async fetchAllStudents(_isDev = true) {
        try {
            const isDev = true;
            const response = await this.client.get('/gharZoho/All_Students', {
                params: { isDev }
            });

            if (response.data && response.data.data && Array.isArray(response.data.data)) {
                return response.data.data;
            }
            return [];
        } catch (error) {
            console.error('[GharSync] Fetch all students failed:', error.message);
            throw new Error(`Failed to fetch all students: ${error.message}`);
        }
    }

    /**
     * Fetch all attendance configurations
     * @param {boolean} _isDev - (Deprecated) Now forced to true
     * @returns {Promise<Object>} Attendance configurations
     */
    async getAllAttendanceConfigurations(_isDev = true) {
        try {
            const isDev = true;
            const response = await this.client.get('/gharZoho/All_Attendance_Configurations', {
                params: { isDev }
            });
            return response.data;
        } catch (error) {
            throw new Error(`Failed to fetch attendance configurations: ${error.message}`);
        }
    }

    /**
     * Fetch student attendance data
     * @param {string} studentId - Student ID from Ghar system
     * @returns {Promise<Object>} Student attendance data
     */
    async getStudentAttendance(studentId) {
        try {
            const response = await this.client.get(`/gharZoho/student/${studentId}/attendance`);
            return response.data;
        } catch (error) {
            throw new Error(`Failed to fetch student attendance: ${error.message}`);
        }
    }

    /**
     * Sync student data from Ghar API to local database
     * @param {string} email - Student email to match
     * @returns {Promise<Object>} Synced data or null
     */
    async syncStudentData(email) {
        if (!email) return null;

        // Declared outside the try: the error messages in the catch use it too.
        const originalEmail = String(email).trim();
        const normalizedEmail = originalEmail.toLowerCase();

        try {
            // Force isDev to true as requested
            const isDev = true; 

            console.log(`[GharAPI] Attempting sync for: "${originalEmail}" (isDev: true)`);

            const tryFetch = async (envMode) => {
                const firstCharacterCapitalized = normalizedEmail.length > 0
                    ? normalizedEmail.charAt(0).toUpperCase() + normalizedEmail.slice(1)
                    : normalizedEmail;
                const emailVariants = [...new Set([
                    originalEmail,
                    normalizedEmail,
                    firstCharacterCapitalized,
                    normalizedEmail.toUpperCase()
                ])];
                for (const emailVariant of emailVariants) {
                    const res = await this.client.get('/gharZoho/students/By/NgEmail', {
                        params: {
                            isDev: envMode,
                            Student_ng_email: emailVariant
                        }
                    });
                    if (res.data?.data?.length > 0) {
                        console.log(`[GharAPI] Found Ghar record using email variant: "${emailVariant}"`);
                        return res;
                    }
                }
                return { data: { data: [] } };
            };

            // Process response (only try with isDev: true as user requested)
            let response = await tryFetch(true);

            // Process response
            if (response.data && response.data.data && Array.isArray(response.data.data) && response.data.data.length > 0) {
                const externalData = response.data.data[0];
                const User = require('../models/User');
                const resolvedStatus = User.resolveGharStatusValue(externalData);
                console.log(`[GharAPI] Found data for ${normalizedEmail}. statusField=${resolvedStatus.key || 'none'}, status=${resolvedStatus.value || 'none'}, keys=${Object.keys(externalData).join(', ')}`);

                await User.syncGharData(normalizedEmail, externalData);
                return externalData;
            }

            console.warn(`[GharAPI] Student not found in Ghar (isDev: true) for email: ${normalizedEmail}`);
            const notFoundError = new Error(`Student not found in Ghar for ${normalizedEmail}`);
            notFoundError.code = 'GHAR_STUDENT_NOT_FOUND';
            throw notFoundError;
        } catch (error) {
            if (error.code === 'GHAR_STUDENT_NOT_FOUND') {
                throw error;
            }
            if (error.name === 'ValidationError') {
                const validationError = new Error(`Database validation failed: ${error.message}`);
                validationError.code = 'GHAR_DATABASE_VALIDATION';
                throw validationError;
            }
            if (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT') {
                const timeoutError = new Error(`Ghar API timed out while syncing ${normalizedEmail}`);
                timeoutError.code = 'GHAR_API_TIMEOUT';
                throw timeoutError;
            }
            if (error.response?.status) {
                const apiError = new Error(`Ghar API returned HTTP ${error.response.status} while syncing ${normalizedEmail}`);
                apiError.code = 'GHAR_API_ERROR';
                throw apiError;
            }
            console.error(`[GharAPI] Sync failed for ${email}:`, error.message);
            throw error;
        }
    }

    /**
     * Batch sync multiple students
     * @param {Array<string>} emails - Array of student emails
     * @returns {Promise<Array>} Array of synced student data
     */
    async batchSyncStudents(emails) {
        try {
            const promises = emails.map(email => this.syncStudentData(email));
            const results = await Promise.allSettled(promises);

            return results.map((result, index) => {
                if (result.status === 'fulfilled' && result.value !== null) {
                    return {
                        email: emails[index],
                        success: true,
                        data: result.value,
                        error: null,
                        reason: null
                    };
                }

                const reason = result.status === 'rejected'
                    ? result.reason
                    : new Error('No data returned from Ghar');
                let userReason = reason.message || 'No data returned from Ghar';

                if (reason.code === 'GHAR_STUDENT_NOT_FOUND') {
                    userReason = 'Student email not found in Ghar';
                } else if (reason.code === 'GHAR_DATABASE_VALIDATION') {
                    userReason = 'Database validation blocked this sync';
                } else if (reason.code === 'GHAR_API_TIMEOUT') {
                    userReason = 'Ghar API timed out';
                } else if (reason.code === 'GHAR_API_ERROR') {
                    userReason = reason.message;
                }

                return {
                    email: emails[index],
                    success: false,
                    data: null,
                    error: reason.message,
                    reason: userReason
                };
            });
        } catch (error) {
            throw new Error(`Batch sync failed: ${error.message}`);
        }
    }

    /**
     * Sends one day of the attendance app's marks to Ghar, with this service's token.
     * @param {object} day - the app's "navgurukul.attendance.day/1" JSON
     */
    async sendAttendance(day) {
        await this.client.post(this.attendanceURL, day, { timeout: 30000 });
    }

    /**
     * Check if API is accessible and token is valid
     * @returns {Promise<boolean>} Whether API is accessible
     */
    async checkConnection() {
        try {
            await this.getAllAttendanceConfigurations();
            return true;
        } catch (error) {
            console.error('Ghar API connection check failed:', error.message);
            return false;
        }
    }
}

// Export singleton instance
module.exports = new GharApiService();

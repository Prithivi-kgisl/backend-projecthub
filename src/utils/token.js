import jwt from 'jsonwebtoken';

export const generateTokens = (user) => {
  const secret = process.env.JWT_SECRET || 'projecthub_jwt_super_secret_key_2026_enterprise_production';
  const refreshSecret = process.env.JWT_REFRESH_SECRET || 'projecthub_jwt_refresh_super_secret_key_2026_enterprise';

  const payload = {
    id: user._id,
    organizationId: user.organizationId,
    role: user.role,
    email: user.email,
  };

  const accessToken = jwt.sign(payload, secret, {
    expiresIn: process.env.JWT_EXPIRE || '24h',
  });

  const refreshToken = jwt.sign({ id: user._id }, refreshSecret, {
    expiresIn: process.env.JWT_REFRESH_EXPIRE || '7d',
  });

  return { accessToken, refreshToken };
};

export const verifyAccessToken = (token) => {
  const secret = process.env.JWT_SECRET || 'projecthub_jwt_super_secret_key_2026_enterprise_production';
  return jwt.verify(token, secret);
};

export const verifyRefreshToken = (token) => {
  const refreshSecret = process.env.JWT_REFRESH_SECRET || 'projecthub_jwt_refresh_super_secret_key_2026_enterprise';
  return jwt.verify(token, refreshSecret);
};

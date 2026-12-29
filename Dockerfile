FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=3000
COPY package*.json ./
RUN npm install --omit=dev --ignore-scripts
COPY db ./db
COPY public ./public
COPY scripts ./scripts
COPY src ./src
USER node
EXPOSE 3000
CMD ["node", "src/server.js"]

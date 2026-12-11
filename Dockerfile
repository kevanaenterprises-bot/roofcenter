FROM node:22-slim
WORKDIR /app
# pdftoppm: turns a PDF of a paper dent count sheet into a picture the AI can read (src/countsheet.js)
RUN apt-get update && apt-get install -y --no-install-recommends poppler-utils && rm -rf /var/lib/apt/lists/*
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY . .
ENV NODE_ENV=production DATA_DIR=/data TZ=America/Phoenix PORT=3000
EXPOSE 3000
CMD ["npm", "start"]

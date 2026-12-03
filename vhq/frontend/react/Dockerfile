FROM node:24-bookworm-slim
WORKDIR /opt/react
RUN npm install --no-save --ignore-scripts --no-package-lock react@19.2.0 react-dom@19.2.0 typescript@5.9.3 @types/react@19.2.2 @types/react-dom@19.2.2
ENV NODE_PATH=/opt/react/node_modules HOME=/tmp
COPY verify.sh verify.cjs /fixture/
RUN chmod 755 /fixture/verify.sh && mkdir -p /work

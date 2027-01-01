#!/bin/sh
# 无限白板：容器启动时准备云端文件目录。
# nginx worker 以 nginx 用户运行，需要该目录可写（宿主机卷挂载进来时也要 chown）。
set -e

DATA_DIR="/usr/share/nginx/html/api/files"
mkdir -p "$DATA_DIR"

if [ "$(id -u)" = "0" ]; then
  chown -R nginx:nginx "$DATA_DIR" 2>/dev/null || true
fi
chmod 775 "$DATA_DIR" 2>/dev/null || true

# Build multi-stage: compila o front (Node) e o back (JDK), e entrega uma
# imagem final só com JRE + estáticos (menor e mais rápida de subir).

# ---- estágio 1: build do front (React/Vite -> dist/) ----
FROM node:22-alpine AS frontbuild

WORKDIR /front

COPY front/package.json front/package-lock.json ./
RUN npm ci

COPY front/ .
RUN npm run build

# ---- estágio 2: compilação do back ----
FROM eclipse-temurin:21-jdk AS build

WORKDIR /app

COPY src/ src/
COPY lib/ lib/

# Mesmos comandos do README, dentro da imagem
RUN javac -encoding UTF-8 -cp "lib/*" -d bin $(find src -name "*.java")

# ---- estágio 3: imagem final ----
FROM eclipse-temurin:21-jre

WORKDIR /app

# Só o necessário pra rodar: classes, jars, estáticos do front e o CSV que o
# banco carrega no boot (casas do Interlegis com a sondagem de SAPLs vivos)
COPY --from=build /app/bin/ bin/
COPY lib/ lib/
COPY --from=frontbuild /front/dist/ front/dist/
COPY casas_legislativas.csv ./

EXPOSE 8080

CMD ["java", "-cp", "bin:lib/*", "com.camera.server.ServidorWeb"]

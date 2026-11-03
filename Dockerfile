# Build multi-stage: compila num JDK e entrega uma imagem final só com JRE
# (menor e mais rápida de subir).

# ---- estágio 1: compilação ----
FROM eclipse-temurin:21-jdk AS build

WORKDIR /app

COPY src/ src/
COPY lib/ lib/

# Mesmos comandos do README, dentro da imagem
RUN javac -encoding UTF-8 -cp "lib/*" -d bin $(find src -name "*.java")

# ---- estágio 2: imagem final ----
FROM eclipse-temurin:21-jre

WORKDIR /app

# Só o necessário pra rodar: classes, jars, páginas e os CSVs que o banco
# carrega no boot (casas do Interlegis + casas com SAPL confirmado)
COPY --from=build /app/bin/ bin/
COPY lib/ lib/
COPY web/ web/
COPY casas_legislativas.csv casas_com_sapl.csv ./

EXPOSE 8080

CMD ["java", "-cp", "bin:lib/*", "com.camera.server.ServidorWeb"]

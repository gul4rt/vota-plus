# Imagem base com JDK (compila o projeto dentro da própria build)
FROM eclipse-temurin:21-jdk

WORKDIR /app

# Código, biblioteca e páginas web (o CSV alimenta o banco no boot)
COPY src/ src/
COPY lib/ lib/
COPY web/ web/
COPY casas_legislativas.csv ./

# Compila (mesmos comandos do README, agora dentro da imagem)
RUN javac -encoding UTF-8 -cp "lib/*" -d bin $(find src -name "*.java")

EXPOSE 8080

CMD ["java", "-cp", "bin:lib/*", "com.camera.server.ServidorWeb"]

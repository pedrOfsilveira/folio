# Google Livros no Folio

1. Em um projeto próprio do Google Cloud, ative **Books API** e crie uma chave dedicada. Restrinja a API à Books API e o aplicativo a sites com a origem do Folio, por exemplo `https://pedrofsilveira.github.io/*`. O navegador envia apenas a origem como referência, sem o caminho. Outros projetos na mesma origem compartilham essa restrição. Defina cotas e monitore o uso.
2. Abra **Settings → Google Livros**, informe a chave e escolha **Ativar**. A chave é visível nas ferramentas do navegador. Não a publique, não reutilize credenciais do Drive e não use segredos de servidor. Desativar ou recarregar encerra a sessão.
3. A busca automática começa na Open Library. Se não houver identificação ou o serviço falhar, o Folio pode consultar o Google Livros. Exige título exato normalizado e autor compatível quando conhecido. Várias edições plausíveis exigem escolha manual. A comparação considera os resultados retornados, sem garantia de unicidade no catálogo inteiro.
4. Em **Detalhes**, abra a busca de edição. **Buscar** consulta a Open Library. **Buscar no Google Livros** envia a consulta atual ao Google. Revise os campos e escolha **Aplicar**. Esta integração importa texto, sem baixar imagens do Google.

A [API pública](https://developers.google.com/books/docs/v1/using) exige identificação. O Folio faz [consultas de volumes](https://developers.google.com/books/docs/v1/reference/volumes/list) com [chave no cabeçalho](https://cloud.google.com/docs/authentication/api-keys-use). As [diretrizes de atribuição](https://developers.google.com/books/branding) exigem o [logotipo oficial](https://books.google.com/googlebooks/images/poweredby.png) junto à busca e aos resultados e um link destacado para cada volume. A imagem local evita requisições externas. Consulte os [termos da Books API](https://developers.google.com/books/terms).

## Biblioteca existente

Abra a lista de livros e expanda **Buscar dados que faltam**. Escolha **Buscar todos sem dados** ou **Selecionar livros**, marque os títulos e use **Buscar selecionados**. Livros já catalogados ou com busca pendente ficam de fora. Essa ação funciona mesmo com a busca de novas importações desligada. Para usar a segunda fonte, ative o Google Livros e marque a opção no lote.

A fila é sequencial. Ela pausa offline e retoma com a conexão enquanto a página continuar aberta. Fechar o painel mantém o lote ativo. **Cancelar busca** interrompe o restante e mantém os resultados já salvos. Ao terminar, escolha **Tentar novamente** para repetir apenas as falhas e buscas sem correspondência segura do último lote, ou **Revisar** para procurar uma edição manualmente. A fila e o resumo do lote são descartados ao recarregar a página.

Para limitar o tráfego conforme as [orientações da Open Library](https://openlibrary.org/developers/api), lotes de cinco livros ou mais consultam até oito títulos por vez via [Search API](https://openlibrary.org/dev/docs/api/search), sem consultas individuais de sinopse à Open Library. Listas truncadas seguem para revisão. O Folio espaça as requisições por serviço em pelo menos 1,1 segundo e respeita o cabeçalho `Retry-After` quando acessível. Ações em outras abas ou dispositivos podem consumir a mesma cota.

Execute `node --test tests/catalog_limits.mjs` para verificar a limitação de chamadas. Com o site em `http://127.0.0.1:3000/`, execute `python tests/catalog_batch_smoke.py` para testar a biblioteca com Chromium e Playwright.

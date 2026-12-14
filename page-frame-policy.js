// Only the PDF and image-book adapters create these page documents themselves.
// A property read from book metadata cannot opt into background frame loading.
const generatedBooks = new WeakSet()
export const markGeneratedPageBook = book => {
    generatedBooks.add(book)
    return book
}
export const isGeneratedPageBook = book => generatedBooks.has(book)
